import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SignupLogEntry, SignupRecord, SignupStatus } from "./types";

/**
 * POC-only persistence.
 * Single JSON file at ./data/signups.json. No migrations, no concurrency
 * locking beyond a coarse in-process mutex. Good enough to demo the
 * Stripe -> Zuora handoff end-to-end.
 */

const DATA_DIR = path.resolve(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "signups.json");

interface StoreShape {
  signups: SignupRecord[];
}

let writeChain: Promise<void> = Promise.resolve();

function ensureFile(): void {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, JSON.stringify({ signups: [] } satisfies StoreShape, null, 2));
  }
}

function readAll(): StoreShape {
  ensureFile();
  const raw = fs.readFileSync(DATA_FILE, "utf-8");
  try {
    return JSON.parse(raw) as StoreShape;
  } catch {
    return { signups: [] };
  }
}

function writeAll(data: StoreShape): Promise<void> {
  ensureFile();
  writeChain = writeChain.then(
    () =>
      new Promise<void>((resolve, reject) => {
        fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2), (err) =>
          err ? reject(err) : resolve()
        );
      })
  );
  return writeChain;
}

export async function createSignup(
  init: Pick<SignupRecord, "email" | "selectedPlan" | "sportAddon" | "source">
): Promise<SignupRecord> {
  const now = new Date().toISOString();
  const record: SignupRecord = {
    id: randomUUID(),
    email: init.email,
    selectedPlan: init.selectedPlan,
    sportAddon: init.sportAddon,
    source: init.source,
    status: "initiated",
    log: [
      {
        at: now,
        step: "init",
        level: "info",
        message: `Signup initiated for ${init.email} on plan=${init.selectedPlan} sport=${init.sportAddon}`,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
  const all = readAll();
  all.signups.push(record);
  await writeAll(all);
  return record;
}

export async function updateSignup(
  id: string,
  patch: Partial<Omit<SignupRecord, "id" | "createdAt" | "log">> & {
    appendLog?: Omit<SignupLogEntry, "at">;
  }
): Promise<SignupRecord | null> {
  const all = readAll();
  const idx = all.signups.findIndex((s) => s.id === id);
  if (idx === -1) return null;

  const current = all.signups[idx];
  const { appendLog, ...rest } = patch;
  const next: SignupRecord = {
    ...current,
    ...rest,
    log: appendLog
      ? [...current.log, { at: new Date().toISOString(), ...appendLog }]
      : current.log,
    updatedAt: new Date().toISOString(),
  };
  all.signups[idx] = next;
  await writeAll(all);
  return next;
}

export async function setStatus(
  id: string,
  status: SignupStatus,
  message?: string
): Promise<SignupRecord | null> {
  return updateSignup(id, {
    status,
    appendLog: {
      step: status,
      level: status === "failed" ? "error" : "info",
      message: message ?? `status=${status}`,
    },
  });
}

export function getSignup(id: string): SignupRecord | null {
  const all = readAll();
  return all.signups.find((s) => s.id === id) ?? null;
}

export function findByCheckoutSession(sessionId: string): SignupRecord | null {
  const all = readAll();
  return all.signups.find((s) => s.stripeCheckoutSessionId === sessionId) ?? null;
}

export function listSignups(limit = 25): SignupRecord[] {
  const all = readAll();
  return [...all.signups]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, limit);
}
