const REVIEW_VERDICT_LINE = /^(?:#{1,6}\s*)?\*{0,2}Verdict:\*{0,2}\s*(.+?)\s*$/gm;

// Status and archive use the first value. Schema and factory require exactly one.
export function reviewVerdicts(content) {
  return Array.from(content.matchAll(REVIEW_VERDICT_LINE), match => {
    const value = match[1].replace(/\*+\s*$/, '').trim();
    let verdict = null;
    if (/^APPROVE/i.test(value)) verdict = 'APPROVE';
    else if (/^REQUEST CHANGES/i.test(value)) verdict = 'REQUEST CHANGES';
    return { value, verdict };
  });
}
