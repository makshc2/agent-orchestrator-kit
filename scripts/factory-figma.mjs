import { designClient, FigmaError, frameUrl, validNodeId } from '../bin/figma.js';

const selectedFields = [
  'id', 'name', 'type', 'visible', 'opacity', 'blendMode', 'rotation', 'clipsContent',
  'absoluteBoundingBox', 'absoluteRenderBounds', 'constraints', 'minWidth', 'minHeight', 'maxWidth', 'maxHeight',
  'layoutMode', 'layoutWrap', 'layoutGrow', 'layoutAlign', 'layoutSizingHorizontal', 'layoutSizingVertical',
  'layoutPositioning', 'primaryAxisSizingMode', 'counterAxisSizingMode', 'primaryAxisAlignItems',
  'gridRowCount', 'gridColumnCount', 'gridRowGap', 'gridColumnGap', 'gridRowsSizing', 'gridColumnsSizing',
  'gridRowSpan', 'gridColumnSpan', 'gridRowAnchorIndex', 'gridColumnAnchorIndex',
  'counterAxisAlignItems', 'counterAxisAlignContent', 'itemSpacing', 'counterAxisSpacing', 'layoutGrids',
  'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'cornerRadius', 'rectangleCornerRadii',
  'cornerSmoothing', 'fills', 'backgroundColor', 'strokes', 'strokeWeight', 'individualStrokeWeights',
  'strokeAlign', 'strokeCap', 'strokeJoin', 'effects', 'characters', 'style', 'styles', 'characterStyleOverrides',
  'styleOverrideTable', 'componentId', 'componentProperties', 'componentPropertyDefinitions',
  'boundVariables', 'explicitVariableModes', 'transitionNodeID', 'transitionDuration', 'transitionEasing',
  'interactions', 'annotations', 'isMask', 'maskType', 'scrollBehavior', 'overflowDirection',
];
const select = (row, fields) => Object.fromEntries(fields.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]]));
const color = c => '#' + [c.r, c.g, c.b, ...(c.a < 1 ? [c.a] : [])]
  .map(n => Math.round(n * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
const numbers = values => [...values].sort((a, b) => a - b).slice(0, 32).join(', ');
const redact = value => value.replace(/https?:\/\/[^\s"]+/gi, '[link]').replace(/figd_[\w-]+/gi, '[redacted]');
const label = value => redact(String(value ?? '')).replace(/[\p{C}<>[\]*_~\x60\\]/gu, ' ').slice(0, 100);
const line = (title, value) => '- ' + title + ' — ' + (value || 'not specified');
const sizeOf = ({ absoluteBoundingBox: b }) => b ? b.width + ' × ' + b.height + ' px' : 'size unknown';

export function imageType(bytes) {
  if (bytes.length >= 45 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) && bytes.readUInt32BE(20)
      && bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) return 'png';
  if (bytes.length >= 20 && bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9) return 'jpg';
  if (bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
      && bytes.readUInt32LE(4) + 8 === bytes.length) return 'webp';
  return null;
}

// Keep only static vector exports. Unsupported SVG features are reported as
// missing assets, never copied verbatim into the project or the brief.
function staticSvg(bytes) {
  const svg = bytes.toString('utf8').trim();
  return /^<svg[\s>]/.test(svg) && /<\/svg>$/.test(svg)
    && !/<(?!\/?(?:svg|path|g|defs|mask|clipPath|rect|circle|ellipse|line|polygon|polyline|linearGradient|radialGradient|stop|use|title|desc)[\s/>])/i.test(svg)
    && !/[\s:](?:on\w+|style|(?:xml:)?base)\s*=|href\s*=\s*(?!["']#)|url\((?!#)|[&\\]|[\u0000-\u0008]/i.test(svg);
}

function visitAliases(value, ids) {
  if (!value || typeof value !== 'object') return;
  if (value.type === 'VARIABLE_ALIAS' && typeof value.id === 'string') ids.add(value.id);
  else for (const nested of Object.values(value)) visitAliases(nested, ids);
}

async function variables(client, file, ids, warnings) {
  if (!ids.size) return;
  if (file.pinned) {
    warnings.add('Historical selection. Variable values use measured layer styles, since the variables endpoint serves the current file.');
    return;
  }
  try {
    const { meta } = await client.json('files/' + file.fileKey + '/variables/local');
    const rows = [];
    for (const id of ids) {
      const variable = meta.variables[id];
      if (!variable || rows.length >= 500) {
        warnings.add('Some variable definitions are unavailable. Use the measured layer values.');
        continue;
      }
      visitAliases(variable.valuesByMode, ids);
      const collection = meta.variableCollections?.[variable.variableCollectionId];
      rows.push({
        ...select(variable, ['id', 'name', 'resolvedType', 'variableCollectionId', 'valuesByMode', 'codeSyntax']),
        ...(collection && { collection: select(collection, ['name', 'modes', 'defaultModeId']) }),
      });
    }
    file.variables = rows;
  } catch {
    warnings.add('Variable names or modes unavailable (check file_variables:read and plan access). Layer bindings and measured values are retained.');
  }
}

function extractFrame(node, selection, summary, sources) {
  const root = node?.document;
  if (!root || root.id !== selection.nodeId || ['DOCUMENT', 'CANVAS'].includes(root.type)) {
    throw new FigmaError('Фрейм Figma недоступний. Скопіюйте посилання на конкретний фрейм або компонент, не на сторінку.');
  }
  const layers = [];
  const components = {};
  const styles = {};
  const variants = new Set();
  function visit(item, parent, hidden, insideIcon) {
    if (++summary.count > 10000) throw new FigmaError('Понад 10 000 шарів. Виберіть менший фрейм Figma.');
    const layer = { parent, ...select(item, selectedFields) };
    layers.push(layer);
    visitAliases(layer, sources.aliases);
    const component = node.components?.[item.componentId];
    if (component && item.componentId) {
      components[item.componentId] = select(component, ['name', 'componentSetId', 'description']);
      summary.components.add(label(component.name));
    }
    for (const [property, value] of Object.entries(item.componentProperties ?? {})) {
      if (value.type === 'VARIANT' || /^(?:state|status|стан)$/iu.test(property)) {
        variants.add(label(item.name || component?.name) + ' · ' + label(property) + ' = ' + label(value.value));
      }
    }
    for (const id of Object.values(item.styles ?? {})) {
      if (node.styles?.[id]) styles[id] = select(node.styles[id], ['name', 'styleType']);
    }
    const invisible = hidden || item.visible === false;
    const box = item.absoluteBoundingBox;
    const vectorGroup = box && box.width <= 96 && box.height <= 96 && item.children?.length
      && item.children.every(n => ['VECTOR', 'BOOLEAN_OPERATION', 'ELLIPSE', 'LINE', 'RECTANGLE'].includes(n.type));
    const icon = !insideIcon && !invisible && validNodeId(item.id) && (
      vectorGroup || ['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'REGULAR_POLYGON'].includes(item.type)
      || /(?:^|[\s/_.-])(?:icon|logo|illustration|іконка|логотип)(?:$|[\s/_.-])/iu.test(item.name)
      || item.exportSettings?.some(e => e.format === 'SVG'));
    if (icon) sources.icons.add(item.id);
    if (!invisible) {
      for (const paint of [...(item.fills ?? []), ...(item.strokes ?? [])]) {
        if (paint.visible === false) continue;
        if (paint.type === 'IMAGE' && paint.imageRef) sources.images.add(paint.imageRef);
        if (paint.type === 'SOLID' && paint.color) {
          summary.colors.add(color({ ...paint.color, a: (paint.color.a ?? 1) * (paint.opacity ?? 1) }));
        }
        for (const stop of paint.gradientStops ?? []) summary.colors.add(color(stop.color));
      }
      const style = item.style;
      if (style?.fontFamily) summary.fonts.add([label(style.fontFamily), style.fontWeight,
        style.fontSize && style.fontSize + 'px', style.lineHeightPx && 'line ' + style.lineHeightPx + 'px'].filter(Boolean).join(' '));
      for (const key of ['itemSpacing', 'counterAxisSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom']) {
        if (Number.isFinite(item[key])) summary.gaps.add(item[key]);
      }
      for (const r of item.rectangleCornerRadii ?? [item.cornerRadius]) if (Number.isFinite(r)) summary.radii.add(r);
    }
    for (const child of item.children ?? []) visit(child, item.id, invisible, insideIcon || icon);
  }
  visit(root, null, false, false);
  summary.structure.push('- ' + label(root.name) + ' (' + root.id + ') — ' + sizeOf(root) + ', '
    + (root.layoutMode ?? 'layout unknown') + ', ' + layers.length + ' layers');
  const regions = (root.children ?? []).filter(n => n.visible !== false).slice(0, 12);
  for (const region of regions) {
    summary.structure.push('  - ' + label(region.name || region.type) + ' (' + region.id + ') — ' + sizeOf(region));
  }
  if (variants.size) summary.structure.push('  - States and variants — ' + [...variants].slice(0, 12).join(', '));
  return { nodeId: root.id, layers, components, styles };
}

async function references(client, file, assets, summary) {
  const ids = file.frames.map(frame => frame.nodeId).join(',');
  const { images } = await client.json('images/' + file.fileKey, {
    ids, format: 'png', scale: 1, use_absolute_bounds: true, ...(file.version && { version: file.version }),
  });
  for (const frame of file.frames) {
    const data = await client.image(images?.[frame.nodeId]);
    if (imageType(data) !== 'png') throw new FigmaError('Figma не повернула коректне PNG-превʼю фрейму.');
    const filename = 'frame-' + (summary.references.length + 1) + '.png';
    assets.set(filename, data);
    frame.reference = 'assets/' + filename;
    summary.references.push(frame.reference + ' — ' + file.fileKey + ' / ' + frame.nodeId);
  }
}

async function exportsFor(client, file, assets, summary, ids, icons) {
  if (!ids.size) return;
  const kind = icons ? 'icon' : 'image';
  const requested = [...ids].slice(0, Math.max(0, 24 - summary[kind]));
  if (ids.size > requested.length) summary.warnings.add('More than 24 ' + kind + ' assets. Check remaining layers before implementation.');
  if (!requested.length) return;
  let urls;
  try {
    const result = icons
      ? await client.json('images/' + file.fileKey, { ids: requested.join(','), format: 'svg', ...(file.version && { version: file.version }) })
      : await client.json('files/' + file.fileKey + '/images');
    urls = result.meta?.images ?? result.images;
  } catch { /* Keep required frame references even when optional exports fail. */ }
  const mapping = Object.create(null);
  const raster = new Map();
  for (const id of requested) {
    const index = ++summary[kind];
    try {
      const bytes = await client.image(urls?.[id]);
      if (icons && !staticSvg(bytes)) {
        raster.set(id, index);
        continue;
      }
      const ext = icons ? 'svg' : imageType(bytes);
      if (!ext) throw Error();
      const filename = kind + '-' + index + '.' + ext;
      assets.set(filename, bytes);
      mapping[id] = 'assets/' + filename;
    } catch {
      mapping[id] = null;
      summary.warnings.add('Missing or unsupported ' + kind + ' exports are marked null in the layer data. Check before implementation.');
    }
  }
  if (raster.size) {
    // Ask Figma to render unsupported vector features. Never execute an SVG to convert it locally.
    const fallback = await client.json('images/' + file.fileKey, {
      ids: [...raster.keys()].join(','), format: 'png', scale: 2, ...(file.version && { version: file.version }),
    }).catch(() => null);
    for (const [id, index] of raster) {
      const bytes = await client.image(fallback?.images?.[id]).catch(() => null);
      if (!bytes || imageType(bytes) !== 'png') {
        mapping[id] = null;
        summary.warnings.add('Some icons have no usable SVG or PNG. Check missing references before implementation.');
        continue;
      }
      const filename = 'icon-' + index + '@2x.png';
      mapping[id] = 'assets/' + filename;
      assets.set(filename, bytes);
      summary.warnings.add('Some icons use 2× PNGs because their SVG features are unsupported.');
    }
  }
  file[icons ? 'iconsByNode' : 'imagesByRef'] = mapping;
}

export async function captureFigma(frames, assets, { cwd, fetch }) {
  const client = designClient(cwd, fetch);
  const groups = new Map();
  for (const frame of frames) {
    const key = frame.fileKey + ':' + (frame.version ?? '');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(frame);
  }
  const summary = {
    colors: new Set(), fonts: new Set(), gaps: new Set(), radii: new Set(), components: new Set(),
    count: 0, image: 0, icon: 0, structure: [], references: [], warnings: new Set(),
  };
  const files = [];
  // Fetch every required reference before spending any requests on optional exports.
  for (const group of groups.values()) {
    const { fileKey, version } = group[0];
    const data = await client.json('files/' + fileKey + '/nodes', {
      ids: group.map(frame => frame.nodeId).join(','), ...(version && { version }),
    });
    if (version && data.version && data.version !== version) throw new FigmaError('Figma повернула іншу версію макета.');
    const sources = { aliases: new Set(), images: new Set(), icons: new Set() };
    const file = {
      fileKey, version: version ?? data.version, pinned: Boolean(version),
      frames: group.map(frame => extractFrame(data.nodes?.[frame.nodeId], frame, summary, sources)),
    };
    await references(client, file, assets, summary);
    files.push({ file, sources });
  }
  for (const { file, sources } of files) {
    await exportsFor(client, file, assets, summary, sources.images, false);
    await exportsFor(client, file, assets, summary, sources.icons, true);
    await variables(client, file, sources.aliases, summary.warnings);
  }
  const manifest = JSON.stringify({ files: files.map(row => row.file) }, (key, value) => {
    if (typeof value !== 'string') return value;
    return redact(value);
  }, 2);
  if (Buffer.byteLength(manifest) > 16 * 1024 * 1024) throw new FigmaError('Забагато даних у макеті. Оберіть менший фрейм.');
  assets.set('figma-nodes.json', manifest + '\n');
  const list = set => [...set].slice(0, 24).join(', ');
  return {
    source: frames.map((frame, index) => '- Figma ' + (index + 1) + ' — ' + frameUrl(frame)).join('\n'),
    structure: [...summary.structure, line('Components', list(summary.components)),
      'Use assets/figma-nodes.json for parent IDs, text, states, sizing, layout, styles, effects, variables and local image/icon mappings.'].join('\n'),
    tokens: [line('Colors', list(summary.colors)), line('Typography', list(summary.fonts)),
      line('Spacing (px)', numbers(summary.gaps)), line('Radii (px)', numbers(summary.radii)),
      line('Bound variables', list(new Set(files.flatMap(({ file }) => file.variables?.map(v => label(v.name)) ?? [])))),
      'These are measured Figma values. The complete per-layer data takes precedence over this summary.'].join('\n'),
    references: summary.references, warnings: [...summary.warnings],
  };
}
