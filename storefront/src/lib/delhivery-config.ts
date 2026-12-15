import { DelhiveryClient, DelhiveryError } from "./delhivery.ts";

export function configuredDelhivery() {
  const environment = process.env.DELHIVERY_ENVIRONMENT;
  const token = process.env.DELHIVERY_API_TOKEN;
  if ((environment !== "staging" && environment !== "production") || !token) {
    throw new DelhiveryError("configuration");
  }
  return new DelhiveryClient({ token, environment, timeoutMs: 6_000 });
}
