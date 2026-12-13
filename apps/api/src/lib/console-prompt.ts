// Preguntas por consola para los scripts de la PC. Lo que se tipea oculto (contraseñas, la clave del papel) no se
// muestra; si la entrada no es una terminal (pruebas), se lee de stdin, una línea por pregunta.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

export interface ConsolePrompter {
  ask(question: string): Promise<string>;
  askHidden(question: string): Promise<string>;
  close(): void;
}

export async function createConsolePrompter(): Promise<ConsolePrompter> {
  if (!process.stdin.isTTY) {
    const lines: string[] = [];
    for await (const line of createInterface({ input: process.stdin })) lines.push(line);
    const next = (q: string) => {
      process.stdout.write(`${q}\n`);
      return Promise.resolve(lines.shift() ?? '');
    };
    return { ask: next, askHidden: next, close: () => undefined };
  }
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const question = (q: string) => new Promise<string>((resolve) => rl.question(q, resolve));
  return {
    ask: (q) => question(q),
    async askHidden(q) {
      process.stdout.write(q);
      muted = true;
      const answer = await question('');
      muted = false;
      process.stdout.write('\n');
      return answer;
    },
    close: () => rl.close(),
  };
}
