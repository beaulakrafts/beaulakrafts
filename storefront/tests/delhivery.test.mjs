import assert from "node:assert/strict";
import test from "node:test";
import { chargeableWeightGrams, DelhiveryClient, DelhiveryError } from "../src/lib/delhivery.ts";

const parcel = { lengthCm: 60, widthCm: 25, heightCm: 40, grossWeightGrams: 6000 };
const input = { pickupPin: "110017", destinationPin: "400064", parcel };
const response = (pin, flag, value = "Y") =>
  Response.json({ delivery_codes: [{ postal_code: { pin: Number(pin), [flag]: value } }] });

test("uses measured parcel dimensions and gross weight for the documented chargeable weight", () => {
  assert.equal(chargeableWeightGrams(parcel), 12000);
  assert.equal(chargeableWeightGrams({ ...parcel, grossWeightGrams: 15000 }), 15000);
  assert.equal(chargeableWeightGrams({ lengthCm: 1, widthCm: 1, heightCm: 1, grossWeightGrams: 1.1 }), 2);
  for (const weight of [0, -1, NaN, Infinity]) {
    assert.throws(() => chargeableWeightGrams({ ...parcel, grossWeightGrams: weight }), DelhiveryError);
  }
});

test("checks pickup and prepaid serviceability before requesting a measured-parcel estimate", async () => {
  const calls = [];
  const client = new DelhiveryClient({
    token: "secret-token", environment: "production",
    fetch: async (url, init) => {
      calls.push({ url: new URL(url), init });
      if (calls.length === 1) return response(input.pickupPin, "pickup");
      if (calls.length === 2) return response(input.destinationPin, "pre_paid");
      return Response.json([{ total_amount: 47.2 }]);
    },
  });
  assert.deepEqual(await client.quote(input), { amount: "47.20", chargeableWeightGrams: 12000 });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].url.pathname, "/c/api/pin-codes/json/");
  assert.equal(calls[0].url.searchParams.get("filter_codes"), "110017");
  assert.equal(calls[1].url.searchParams.get("filter_codes"), "400064");
  assert.equal(calls[2].url.pathname, "/api/kinko/v1/invoice/charges/.json");
  assert.equal(calls[2].url.searchParams.get("cgm"), "12000");
  assert.equal(calls[2].url.searchParams.get("pt"), "Pre-paid");
  assert.equal(calls[2].url.searchParams.get("md"), "S");
  for (const call of calls) {
    assert.equal(call.init.headers.Authorization, "Token secret-token");
    assert.equal(call.init.redirect, "error");
    assert.equal(call.url.toString().includes("secret-token"), false);
  }
});

test("unserviceable pickup or destination stops before requesting a rate", async () => {
  for (const unavailableAt of [1, 2]) {
    let calls = 0;
    const client = new DelhiveryClient({
      token: "secret-token", environment: "staging",
      fetch: async () => {
        calls++;
        if (calls === unavailableAt) return Response.json({ delivery_codes: [] });
        return response(input.pickupPin, "pickup");
      },
    });
    await assert.rejects(client.quote(input), (error) => error.kind === "unavailable");
    assert.equal(calls, unavailableAt);
  }
  const client = new DelhiveryClient({
    token: "secret-token", environment: "production",
    fetch: async () => response(input.pickupPin, "pickup", "N"),
  });
  await assert.rejects(client.quote(input), (error) => error.kind === "unavailable");
  let calls = 0;
  const destination = new DelhiveryClient({
    token: "secret-token", environment: "production",
    fetch: async () => ++calls === 1
      ? response(input.pickupPin, "pickup")
      : response(input.destinationPin, "pre_paid", "N"),
  });
  await assert.rejects(destination.quote(input), (error) => error.kind === "unavailable");
  assert.equal(calls, 2);
});

test("rejects malformed or unsuccessful provider responses without exposing secrets", async () => {
  for (const apiResponse of [
    () => new Response("failed secret-token", { status: 500 }),
    () => Response.json({ delivery_codes: [{ postal_code: { pin: 999999, pickup: "Y" } }] }),
    () => Response.json({ delivery_codes: [{ postal_code: { pin: 110017 } }] }),
    () => new Response("not JSON"),
  ]) {
    const client = new DelhiveryClient({ token: "secret-token", environment: "production", fetch: async () => apiResponse() });
    await assert.rejects(client.quote(input), (error) => error.kind === "provider" && !error.message.includes("secret-token"));
  }
  let calls = 0;
  const client = new DelhiveryClient({
    token: "secret-token", environment: "production",
    fetch: async () => {
      calls++;
      if (calls === 1) return response(input.pickupPin, "pickup");
      if (calls === 2) return response(input.destinationPin, "pre_paid");
      return Response.json([{ total_amount: 0 }]);
    },
  });
  await assert.rejects(client.quote(input), (error) => error.kind === "provider");
});

test("times out even if fetch does not settle and blocks invalid measurements before calling the API", async () => {
  let calls = 0;
  const client = new DelhiveryClient({
    token: "secret-token", environment: "production", timeoutMs: 20,
    fetch: async () => { calls++; return new Promise(() => {}); },
  });
  await assert.rejects(client.quote({ ...input, parcel: { ...parcel, lengthCm: 0 } }), (error) => error.kind === "invalid_parcel");
  assert.equal(calls, 0);
  await assert.rejects(client.quote(input), (error) => error.kind === "timeout");
});

test("times out while reading a stalled provider response body", async () => {
  const client = new DelhiveryClient({
    token: "secret-token", environment: "production", timeoutMs: 20,
    fetch: async () => new Response(new ReadableStream({ start() {} })),
  });
  await assert.rejects(client.quote(input), (error) => error.kind === "timeout");
});
