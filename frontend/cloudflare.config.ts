import { bindings, defineConfig, triggers, type InferEnv } from "cf/config";

const config = defineConfig(({ mode }) => ({
  worker: {
    name: "sjedule",
    compatibilityDate: "2026-12-21",
    entrypoint: "../api/src/index.ts",
    domains: ["sjedule.com"],
    workersDev: false,
    triggers: [triggers.scheduled({ schedule: "17 2 * * *" })],
    previewUrls: false,
    assets: {
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/api/*"],
    },
    env: {
      DB: bindings.d1({ id: "ad6449e5-434b-473c-af05-926ce476c90e" }),
      AUTH_LIMIT: bindings.rateLimit({
        namespace: "723410",
        simple: { limit: 20, period: 60 },
      }),
      EMAIL: bindings.sendEmail({ allowedSenderAddresses: ["hello@sjedule.com"] }),
      APP_ORIGIN: bindings.text(mode === "development" ? "http://localhost:5173" : "https://sjedule.com"),
    },
    observability: {
      enabled: true,
      redactQueryString: true,
      headSamplingRate: 0.1,
      traces: { enabled: true, headSamplingRate: 0.01 },
    },
  },
}));

export default config;
export type Env = InferEnv<ReturnType<typeof config>["worker"]>;
