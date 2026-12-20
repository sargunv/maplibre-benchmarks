import { execFile } from "node:child_process";
import { promisify } from "node:util";
export async function reverse(device: string, port: string) {
  const call = async (...args: string[]) =>
    (
      await promisify(execFile)("adb", ["-s", device, "reverse", ...args], {
        timeout: 10000,
      })
    ).stdout;
  const local = "tcp:7357",
    remote = "tcp:" + port;
  const entry = (await call("--list"))
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .find((parts) => parts.at(-2) === local);
  if (entry) {
    if (entry.at(-1) !== remote)
      throw Error("Device port 7357 is already forwarded elsewhere");
    return;
  }
  await call("--no-rebind", local, remote);
  return async () => {
    await call("--remove", local).catch((e: unknown) => console.error(e));
  };
}
