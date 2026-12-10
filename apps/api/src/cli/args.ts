/** Takes `--name <value>` out of `args`; `undefined` when absent, `usage` thrown when it has no value. */
export function takeOption(args: string[], name: string, usage: string): string | undefined {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  const value = args[at + 1]?.trim();
  if (!value) throw new Error(usage);
  args.splice(at, 2);
  return value;
}
