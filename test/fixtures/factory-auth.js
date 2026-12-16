// Used by the offline CLI doubles before they read the generation request.
export const statusReply = {
  claude: `if (process.argv.slice(2).join(' ') === '--safe-mode auth status --json') {
    console.log('{"loggedIn":true,"authMethod":"claude.ai"}'); process.exit(0);
  }`,
  codex: `if (process.argv.slice(2).join(' ') === 'login status') {
    console.error('Logged in using ChatGPT'); process.exit(0);
  }`,
  'cursor-agent': `if (process.argv.slice(2).join(' ') === 'status --format json') {
    console.log('{"status":"authenticated","isAuthenticated":true,"hasAccessToken":true,"hasRefreshToken":true}'); process.exit(0);
  }`,
  adapter: `// factory-auth-status-v1
  if (process.argv.slice(2).join(' ') === '--factory-auth-status') {
    console.log('{"authenticated":true}'); process.exit(0);
  }\n`,
};
