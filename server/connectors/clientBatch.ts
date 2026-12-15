import { execFile } from 'node:child_process';
import { AppError } from '../appError.ts';

// fail2ban-client is a Python process per question, some 50 ms of CPU each, while fail2ban answers on
// its socket in well under a millisecond. Pages ask several questions per jail: what is asked while
// another read runs goes together in one process, over one connection, with fail2ban's own client
// classes (same texts as fail2ban-client prints). -I: nothing from the current folder is imported.
const BATCH_READER = `
import json, sys
try:
    from fail2ban.client.csocket import CSocket
    from fail2ban.client.beautifier import Beautifier
except ImportError:
    sys.exit(3)
beautifier = Beautifier()
answers = []
client = CSocket(sys.argv[1], timeout=10)
for command in json.load(sys.stdin):
    beautifier.setInputCmd(command)
    try:
        code, value = client.send(command)
        text = beautifier.beautify(value) if code == 0 else beautifier.beautifyError(value)
        answers.append([code == 0, str(text)])
    except OSError:
        raise
    except Exception:
        answers.append([False, ''])
client.close()
json.dump(answers, sys.stdout)
`;

type Answer = { ok: boolean; text: string };
// null: no fail2ban classes for this python3, the caller asks one by one
export type RunBatch = (socketPath: string, commands: string[][]) => Promise<Answer[] | null>;

// The system's own, which fail2ban's package installs its classes for, never one found in PATH
const PYTHON = '/usr/bin/python3';
const NO_MODULE = 3;
const BATCH_MAX = 200;
const BATCH_TIMEOUT_MS = 30_000;
// fail2ban's classes may come back (a package being upgraded): tried again after this
const RETRY_MS = 10 * 60_000;
// Jails fed by blocklists can list tens of thousands of addresses each
const MAX_OUTPUT = 128 * 1024 * 1024;

export const runPythonBatch: RunBatch = (socketPath, commands) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      PYTHON,
      ['-I', '-c', BATCH_READER, socketPath],
      { timeout: BATCH_TIMEOUT_MS, maxBuffer: MAX_OUTPUT },
      (err, stdout) => {
        if (err) {
          const missing = err.code === NO_MODULE || (err as NodeJS.ErrnoException).code === 'ENOENT';
          if (missing) resolve(null);
          else reject(new AppError('UNAVAILABLE', 'fail2ban did not answer'));
          return;
        }
        try {
          resolve((JSON.parse(stdout) as [boolean, string][]).map(([ok, text]) => ({ ok, text: text.trim() })));
        } catch {
          reject(new AppError('UNAVAILABLE', 'fail2ban did not answer'));
        }
      },
    );
    // A process that ends before reading its input: the callback above says why
    child.stdin?.on('error', () => {});
    child.stdin?.end(JSON.stringify(commands));
  });

type Waiting = { args: string[]; answer: Promise<string>; settle: (value: string | Promise<string>) => void };

// Only reads: a question waiting twice is asked once, for both
export const isRead = (args: string[]) => args[0] === 'status' || args[0] === 'get';

type Ask = (args: string[]) => Promise<string>;
// Connectors are made for each request: they share the queue of their fail2ban
const readers = new Map<string, Ask>();

export function sharedReader(socketPath: string, single: Ask): Ask {
  const reader = readers.get(socketPath) ?? batchedReader(socketPath, single);
  readers.set(socketPath, reader);
  return reader;
}

// One per fail2ban socket. `single` asks one question the usual way, through fail2ban-client.
export function batchedReader(socketPath: string, single: Ask, runBatch: RunBatch = runPythonBatch): Ask {
  const queue = new Map<string, Waiting>();
  let running = false;
  let oneByOneUntil = 0;

  const askEach = (batch: Waiting[]) =>
    Promise.all(
      batch.map(async (w) => {
        const answer = single(w.args);
        w.settle(answer);
        // Only waited for here: whoever asked gets the error
        await answer.catch(() => {});
      }),
    );

  async function send(batch: Waiting[]) {
    if (batch.length === 1 || Date.now() < oneByOneUntil) {
      await askEach(batch);
      return;
    }
    let answers: Answer[] | null;
    try {
      answers = await runBatch(
        socketPath,
        batch.map((w) => w.args),
      );
    } catch (err) {
      for (const w of batch) w.settle(Promise.reject(err));
      return;
    }
    if (answers?.length !== batch.length) {
      oneByOneUntil = Date.now() + RETRY_MS;
      await askEach(batch);
      return;
    }
    batch.forEach((w, i) => {
      const { ok, text } = answers[i] as Answer;
      w.settle(ok ? text : Promise.reject(refusal(text)));
    });
  }

  async function drain() {
    running = true;
    while (queue.size > 0) {
      const batch = [...queue.values()].slice(0, BATCH_MAX);
      for (const w of batch) queue.delete(JSON.stringify(w.args));
      await send(batch);
    }
    running = false;
  }

  return (args) => {
    const key = JSON.stringify(args);
    const same = queue.get(key);
    if (same) return same.answer;
    let settle: Waiting['settle'] = () => {};
    const answer = new Promise<string>((resolve) => {
      settle = resolve;
    });
    queue.set(key, { args, answer, settle });
    // The questions asked in the same turn go together
    if (!running) {
      running = true;
      setImmediate(drain);
    }
    return answer;
  };
}

// fail2ban's own words stay out of the response, they can hold server paths
export const refusal = (text: string) =>
  text.includes('does not exist')
    ? new AppError('NOT_FOUND', 'Jail not found')
    : new AppError('UNAVAILABLE', 'fail2ban did not answer');
