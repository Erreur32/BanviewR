import template from '../docker-compose.agent.yml?raw';

// The repository's agent compose file, filled with this central's address and a fresh code
export const agentCompose = (centralUrl: string, code: string) =>
  template.replace('https://banviewr.example.org', centralUrl).replace('bvre_paste-the-code-here', code);

const RELEASES = 'https://github.com/Erreur32/BanviewR/releases/download';
// Typed by hand, then pasted into a root shell: only what an address is made of goes through
const shellSafe = (text: string) => text.replace(/[^A-Za-z0-9._:/[\]-]/g, '');

// Without Docker: the installer of this central's own version, which downloads the agent binary of
// that version, checks it and sets up the systemd service
export const agentInstallCommand = (centralUrl: string, code: string, version: string) =>
  `curl -fsSL ${RELEASES}/v${shellSafe(version)}/install-agent.sh | sh -s -- --version ${shellSafe(version)} --central '${shellSafe(centralUrl)}' --code '${shellSafe(code)}'`;
