import { createModel, listModels, type Model, type ModelSettings } from "../core/model";

/** The AI model that explains the mistakes. */
export type Coach = {
  /** As its service writes it, such as "google/gemma-4-e4b". */
  name: string;
  model: Model;
  /** Where games are sent, if that isn't this computer (PRIVATE-04). */
  sentTo?: string;
  /** What to do if the model can't be used now, in words for the player, or nothing if it can. */
  findProblem: () => Promise<string | undefined>;
};

/** The coach, or what's wrong with its settings. Both are missing if no model is set. */
export type Connection = { coach?: Coach; problem?: string };

/** How long the model's service gets to say which models it has. */
const CHECK_MS = 3_000;

/** This computer, by the names it has inside Docker and outside it. */
const THIS_COMPUTER = /^(localhost|127(\.\d+){3}|\[::1\]|host\.docker\.internal)$/;

/** Reads the model's settings (MODEL-01). It isn't asked anything until it's needed. */
export function connect(env: Record<string, string | undefined>): Connection {
  const url = env.MODEL_URL?.trim();
  const name = env.MODEL_NAME?.trim();
  if (!url && !name) return {};
  if (!url) return { problem: "MODEL_URL is missing from .env." };
  if (!name) return { problem: "MODEL_NAME is missing from .env." };
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    return {
      problem: "MODEL_URL in .env must be an address that starts with http:// or https://.",
    };
  }

  const reasoning = env.MODEL_REASONING?.trim();
  const settings: ModelSettings = { url, name, key: env.MODEL_KEY, reasoning };
  const { hostname } = new URL(url);
  return {
    coach: {
      name,
      model: timed(createModel(settings)),
      sentTo: THIS_COMPUTER.test(hostname) ? undefined : hostname,
      findProblem: () => findProblem(settings, hostname),
    },
  };
}

/** The messages never include the original error, as it can repeat the key (MODEL-03). */
async function findProblem(settings: ModelSettings, hostname: string) {
  const signal = AbortSignal.timeout(CHECK_MS);
  let names: unknown[] | undefined;
  try {
    names = await listModels(settings, signal);
  } catch {
    if (hostname === "localhost" || hostname === "127.0.0.1") {
      return "It can't be reached. In MODEL_URL in .env, this computer is host.docker.internal, not localhost.";
    }
    return "It can't be reached. Check that LM Studio, or whatever runs it, is on, and that MODEL_URL in .env is right.";
  }
  if (!names) {
    return "Its service didn't give a list of models. Check MODEL_URL in .env, and MODEL_KEY if it needs one.";
  }
  if (!names.includes(settings.name)) {
    return "Its service doesn't list that model. Check that it's downloaded or loaded there, and that MODEL_NAME in .env is right.";
  }
  return undefined;
}

/** Logs how long each response takes, as they should all be quick, and nothing else about it. */
function timed(model: Model): Model {
  return {
    async chat(...request) {
      const start = performance.now();
      const seconds = () => ((performance.now() - start) / 1000).toFixed(1);
      try {
        const reply = await model.chat(...request);
        console.log(`The AI model took ${seconds()} seconds to respond`);
        return reply;
      } catch (error) {
        console.log(`The AI model failed after ${seconds()} seconds`);
        throw error;
      }
    },
  };
}
