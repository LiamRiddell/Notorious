/**
 * @module
 * A stand-in for the credential store the core reaches through the host (#1439), for the key
 * store tests: a map, a record of every request, and switches that make requests fail with words
 * holding what they were handed, as a careless store might, or lose what they were given. The
 * device keys the core keeps beside every vault's (`Notorious/device/<vault id>`, ADR-0404) are kept
 * apart and well: they are in no test's count of requests and no fault touches them.
 */
import { IOError } from "@notorious/validation/errors";
import type { SecretPort } from "../../src/secretPort.ts";

/**
 * How the stand-in misbehaves: `fail` refuses every request, `failPut` refuses the puts it names
 * by their count from 1, `dropWrites` answers every put and keeps nothing, and `answer` is what
 * every read answers instead of what was kept.
 */
export interface StandInFaults {
  readonly fail?: boolean;
  readonly failPut?: readonly number[];
  readonly dropWrites?: boolean;
  readonly answer?: string;
}

/**
 * The stand-in, what it keeps and every request it was asked, in order.
 */
export interface StandInSecrets {
  readonly port: SecretPort;
  readonly kept: Map<string, string>;
  readonly asked: string[];
}

/**
 * A stand-in credential store over a map, misbehaving as `faults` says.
 */
export function standInSecrets(faults: StandInFaults = {}): StandInSecrets {
  const kept = new Map<string, string>();
  const asked: string[] = [];
  let puts = 0;
  const refuse = (what: string) =>
    Promise.reject(new IOError({ message: `the store refused ${what}`, part: "shell" }));
  const devices = new Map<string, string>();
  const isDevice = (target: string) => target.startsWith("Notorious/device/");
  const port: SecretPort = {
    available: true,
    put: (target, secret) => {
      if (isDevice(target)) return Promise.resolve(void devices.set(target, secret));
      asked.push(`put ${target}`);
      puts += 1;
      if (faults.fail === true || faults.failPut?.includes(puts) === true) {
        return refuse(`${target} ${secret}`);
      }
      if (faults.dropWrites !== true) kept.set(target, secret);
      return Promise.resolve();
    },
    get: (target) => {
      if (isDevice(target)) return Promise.resolve(devices.get(target) ?? null);
      asked.push(`get ${target}`);
      if (faults.fail === true) return refuse(target);
      return Promise.resolve(faults.answer ?? kept.get(target) ?? null);
    },
    remove: (target) => {
      if (isDevice(target)) return Promise.resolve(void devices.delete(target));
      asked.push(`remove ${target}`);
      if (faults.fail === true) return refuse(target);
      kept.delete(target);
      return Promise.resolve();
    },
  };
  return { port, kept, asked };
}
