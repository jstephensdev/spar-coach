import type { CoachStatus } from "../server/server";
import { shortName } from "./gameWords";

/** Which model is set and whether it can be used (PAGE-02), and where games go (PRIVATE-04). */
export function CoachLine({ name, sentTo, problem }: CoachStatus) {
  if (!name && !problem) return null;
  const model = name && shortName(name);
  return (
    <div className="coach-line">
      <p>
        {problem
          ? `AI coach: ${model ? `${model}, ` : ""}not connected. ${problem} You can still see the mistakes Stockfish finds.`
          : `AI coach: ${model}, connected`}
      </p>
      {sentTo && (
        <p>The game you choose will be sent to {sentTo}. Nothing else in your backup is sent.</p>
      )}
    </div>
  );
}
