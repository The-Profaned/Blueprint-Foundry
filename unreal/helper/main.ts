import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { format } from 'node:util';
import { Session, type Request } from './session';
import { READ_ONE, readCategoriesOf } from './worldSave';

// Unreal starts this program and talks to it over its input and output: one JSON request on
// each line, answered in order by one line of JSON. Its one argument is the models folder.

const appData = process.env.APPDATA ?? join(homedir(), '.config');
// Checks set folders of their own, so that they leave the person's hotbar and blueprints alone.
const data = process.env.DESIGNER_DATA ?? join(appData, 'Blueprint Designer');

// Anything printed would be mistaken for an answer. That goes for errors too: Unreal gives a program one pipe for both.
const log = join(data, 'helper.log');
const write = (...words: unknown[]) => {
  try {
    appendFileSync(log, `${format(...words)}\n`);
  } catch {
    // Nobody can be told.
  }
};
console.log = console.info = console.warn = console.error = write;

// gameCategories starts this program too, for one save.
if (process.argv[2] === READ_ONE) process.stdout.write(JSON.stringify(readCategoriesOf(process.argv[3]!)));
else await serve();

async function serve(): Promise<void> {
  try {
    mkdirSync(data, { recursive: true });
    writeFileSync(log, '');
  } catch {
    // It works without a log.
  }

  const session = new Session(join(data, 'backups'), process.env.DESIGNER_GAME, process.argv[2]);

  // When Unreal closes with answers still to come, nobody reads them. A save that is still waiting has to go on.
  process.stdout.on('error', () => {});
  process.on('uncaughtException', (error) => {
    write(error);
    session.close();
    process.exit(1);
  });

  for await (const line of createInterface({ input: process.stdin })) {
    let reply: object;
    let request: Partial<Request & { path: string }> = {};
    try {
      request = JSON.parse(line) as Request;
      reply = await session.handle(request as Request);
    } catch (error) {
      reply = { is: 'failed', message: error instanceof Error ? error.message : String(error), to: request.do, path: request.path };
    }
    process.stdout.write(`${JSON.stringify(reply)}\n`);
  }

  // Unreal has closed, or crashed.
  session.close();
}
