export default function config(env: { command: string; mode: string }): { title: string } {
  return { title: `mode is ${env.mode}` };
}
