import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const [dir, command, , number, head] = process.argv.slice(2);
const path = `${dir}/pr-${number}.json`;
const faults = existsSync(`${dir}/faults`) ? readFileSync(`${dir}/faults`, "utf8").split("\n") : [];

function told(fault) {
  return faults.includes(fault) || faults.includes(`${fault} ${number}`);
}

function note(step) {
  appendFileSync(`${dir}/log`, `${JSON.stringify({ step, number: Number(number), pid: process.pid })}\n`);
}

function answer(printed, code = 0) {
  process.stdout.write(`${JSON.stringify(printed)}\n`, () => process.exit(code));
}

function pullRequest() {
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : { state: "OPEN", head: "rev-one" };
}

// node --test runs every file under test/, this one too, and then there is no command
if (command === undefined) process.exit(0);
note(command);
if (command === "probe") {
  if (told("probe unreadable")) answer({ errors: ["offline"] }, 1);
  else answer(pullRequest());
} else {
  if (told("merge offline")) answer({ errors: ["offline"] }, 1);
  else if (told("merge garbage")) process.stdout.write("<html>502</html>\n", () => process.exit(0));
  else {
    while (told("merge slow") && existsSync(dir) && !existsSync(`${dir}/release`)) await sleep(20);
    const { state, head: now } = pullRequest();
    if (!existsSync(dir)) process.exit(1);
    else if (state !== "OPEN") answer({ merged: false, refused: [`PR is ${state}`] }, 1);
    else if (now !== head) answer({ merged: false, refused: ["PR changed after the approval"] }, 1);
    else if (told("merge blocked")) answer({ merged: false, refused: ["checks failed"] }, 1);
    else {
      writeFileSync(path, JSON.stringify({ state: "MERGED", head }));
      note("effect");
      if (told("merge unconfirmed")) answer({ errors: ["the result could not be read"] }, 1);
      else answer({ merged: true });
    }
  }
}
