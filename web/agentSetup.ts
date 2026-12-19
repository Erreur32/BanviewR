import template from '../docker-compose.agent.yml?raw';

export type AgentWay = 'docker' | 'binary';
// What the admin ticks when adding an agent. It only fills the file or the command run on the
// agent's machine: that machine still decides, the central cannot turn any of it on.
export type AgentRights = {
  write: boolean;
  config: 'off' | 'read' | 'write';
  blocklists: boolean;
  logs: boolean;
  // Binary only: the central may update it to its own version (AGENT_AUTO_UPDATE, --auto-update)
  autoUpdate: boolean;
};
export const NO_RIGHTS: AgentRights = {
  write: false,
  config: 'off',
  blocklists: false,
  logs: false,
  autoUpdate: false,
};

// The two usual choices. Read only: the central sees everything (config files with secrets masked,
// fail2ban's log) and changes nothing; full: it may also ban, edit the config and load blocklists.
// Both keep the binary agent up to date.
export const READ_ONLY_RIGHTS: AgentRights = {
  write: false,
  config: 'read',
  blocklists: false,
  logs: true,
  autoUpdate: true,
};
export const FULL_RIGHTS: AgentRights = {
  write: true,
  config: 'write',
  blocklists: true,
  logs: true,
  autoUpdate: true,
};
export type RightsPreset = 'readOnly' | 'full' | 'custom';

// Which choice these rights are, auto-update left aside on a Docker agent (it has none)
export function presetOf(rights: AgentRights, way: AgentWay): RightsPreset {
  const same = (preset: AgentRights) =>
    (Object.keys(preset) as (keyof AgentRights)[]).every(
      (key) => (key === 'autoUpdate' && way === 'docker') || preset[key] === rights[key],
    );
  if (same(READ_ONLY_RIGHTS)) return 'readOnly';
  return same(FULL_RIGHTS) ? 'full' : 'custom';
}

// What the agent itself accepts: changing config and loading blocklists also need AGENT_WRITE
export const effectiveRights = (rights: AgentRights): AgentRights => ({
  ...rights,
  config: rights.config === 'write' && !rights.write ? 'read' : rights.config,
  blocklists: rights.blocklists && rights.write,
});

// Turns "      # KEY: value" into "      KEY: value", keeping the indentation
const uncomment = (text: string, line: string) => text.replace(`# ${line}`, line);

// The repository's agent compose file, filled with this central's address, a fresh code and the
// rights ticked (their commented lines turned on, with the volumes they need)
// The central as the agent reaches it: a domain in https; an IP and port in https with the
// central's own certificate, pinned by its fingerprint (AGENT_TLS_PORT); an IP and port in plain http
export type CentralWay = 'domain' | 'ipTls' | 'ip';
export type CentralChoice = { way: CentralWay; domainUrl: string; ip: string; port: string };
export function buildCentralUrl({ way, domainUrl, ip, port }: CentralChoice) {
  if (way === 'domain') return domainUrl.trim();
  const host = ip.trim();
  const scheme = way === 'ipTls' ? 'https' : 'http';
  return `${scheme}://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port.trim()}`;
}
const isPlainHttp = (url: string) => url.trim().toLowerCase().startsWith('http:');

// fingerprint: the central's own certificate, which an agent reaching it by IP in https pins
export function agentCompose(
  centralUrl: string,
  code: string,
  chosen: AgentRights = NO_RIGHTS,
  fingerprint: string | null = null,
) {
  const rights = effectiveRights(chosen);
  let yml = template.replace('https://banviewr.example.org', centralUrl).replace('bvre_paste-the-code-here', code);
  if (isPlainHttp(centralUrl)) yml = uncomment(yml, 'AGENT_ALLOW_INSECURE: "true"');
  if (fingerprint) {
    yml = uncomment(yml, 'CENTRAL_FINGERPRINT: ""').replace(
      'CENTRAL_FINGERPRINT: ""',
      `CENTRAL_FINGERPRINT: "${fingerprint}"`,
    );
  }
  if (rights.write) yml = uncomment(yml, 'AGENT_WRITE: "true"');
  if (rights.config !== 'off') {
    yml = uncomment(yml, 'AGENT_CONFIG: "true"');
    if (rights.config === 'read') yml = yml.replace('AGENT_CONFIG: "true"', 'AGENT_CONFIG: "read"');
  }
  // The machine profile of the Library reads the host's programs
  if (rights.config !== 'off') yml = uncomment(yml, '- /usr:/host/usr:ro');
  if (rights.config === 'write') {
    for (const dir of ['jail.d', 'filter.d', 'fail2ban.d']) {
      yml = uncomment(yml, `- /etc/fail2ban/${dir}:/etc/fail2ban/${dir}`);
    }
  }
  if (rights.blocklists) yml = uncomment(yml, 'AGENT_BLOCKLISTS: "true"');
  if (rights.logs) yml = uncomment(yml, 'AGENT_LOGS: "true"');
  return yml;
}

const RELEASES = 'https://github.com/Erreur32/BanviewR/releases/download';
// Typed by hand, then pasted into a root shell: only what an address is made of goes through
const shellSafe = (text: string) => text.replace(/[^A-Za-z0-9._:/[\]-]/g, '');

// Without Docker: the installer of this central's own version, which downloads the agent binary of
// that version, checks it, writes the rights ticked into its settings and sets up the service
export function agentInstallCommand(
  centralUrl: string,
  code: string,
  version: string,
  chosen = NO_RIGHTS,
  fingerprint: string | null = null,
) {
  const rights = effectiveRights(chosen);
  const v = shellSafe(version);
  const options = [
    `--version ${v}`,
    `--central '${shellSafe(centralUrl)}'`,
    `--code '${shellSafe(code)}'`,
    // Plain http is refused by the installer unless it is asked for
    isPlainHttp(centralUrl) && '--insecure',
    fingerprint && `--fingerprint ${shellSafe(fingerprint)}`,
    rights.write && '--write',
    rights.config !== 'off' && `--config ${rights.config}`,
    rights.blocklists && '--blocklists',
    rights.logs && '--logs',
    rights.autoUpdate && '--auto-update',
  ].filter(Boolean);
  return `curl -fsSL ${RELEASES}/v${v}/install-agent.sh | sh -s -- ${options.join(' ')}`;
}

// Words people add to a machine's name when they add its agent again: "myoueb-agent", "Myoueb bin"
const NOISE = /(agent|docker|binaire|binary|bin|systemd|new|nouveau|old|ancien)/g;
const machineKey = (name: string) =>
  name
    .toLowerCase()
    .replace(NOISE, '')
    .replace(/[^a-z0-9]/g, '');

// The agent instances whose name looks like the one typed: probably the same machine, whose agent
// should be replaced (history and blocklists kept) rather than added as a new, empty instance
export function sameMachine<T extends { name: string }>(typed: string, instances: readonly T[]): T[] {
  const key = machineKey(typed);
  if (key.length < 3) return [];
  return instances.filter((instance) => {
    const other = machineKey(instance.name);
    return other.length >= 3 && (other.includes(key) || key.includes(other));
  });
}

// What to run on the agent's machine to bring it to this server's version. Nothing updates by
// itself: the admin runs it there.
export function agentUpdateCommand(runtime: 'container' | 'binary' | null, version: string) {
  const v = shellSafe(version);
  if (runtime === 'binary') {
    return `curl -fsSL ${RELEASES}/v${v}/install-agent.sh | sh -s -- --version ${v} --upgrade`;
  }
  return 'docker compose pull && docker compose up -d';
}
