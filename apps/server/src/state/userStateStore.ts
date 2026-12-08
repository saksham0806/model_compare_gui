import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { type UserState, UserStateSchema } from "@model-compare/shared";
import { createUserStateStoreWithStorage, type UserStateStore } from "./userState.js";

export * from "./userState.js";

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "ENOENT"
  );
}

/** Create an atomic, mutex-serialized JSON store for local user state. */
export function createUserStateStore(filePath: string): UserStateStore {
  return createUserStateStoreWithStorage({
    async read(): Promise<UserState> {
      try {
        const raw = await readFile(filePath, "utf8");
        return UserStateSchema.parse(JSON.parse(raw));
      } catch (error) {
        if (isEnoent(error)) {
          return UserStateSchema.parse({});
        }
        throw error;
      }
    },
    async write(state: UserState): Promise<void> {
      const validated = UserStateSchema.parse(state);
      await mkdir(dirname(filePath), { recursive: true });
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      try {
        await writeFile(
          tmpPath,
          `${JSON.stringify(validated, null, 2)}\n`,
          "utf8"
        );
        await rename(tmpPath, filePath);
      } catch (error) {
        await unlink(tmpPath).catch(() => undefined);
        throw error;
      }
    },
  });
}
