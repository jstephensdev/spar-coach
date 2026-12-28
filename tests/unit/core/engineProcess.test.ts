import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";
import { startEngine } from "../../../src/core/engineProcess";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

test("AGENT-03: when the computer can't start another process, that's an error, not a crash", () => {
  // What Node gives when it's out of file handles: no streams, and an error event soon after.
  const child = new EventEmitter();
  vi.mocked(spawn).mockReturnValue(child as ReturnType<typeof spawn>);

  expect(() => startEngine()).toThrow("Stockfish couldn't be started");
  // With nobody listening, this would throw and stop the coach.
  expect(() => child.emit("error", new Error("spawn EMFILE"))).not.toThrow();
});
