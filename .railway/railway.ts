import { startScript, tailscaleImage } from "./tailscale.ts";
import {
  defineRailway,
  github,
  image,
  postgres,
  preserve,
  project,
  service,
  type ProjectDefinition,
  volume,
} from "railway/iac";

type ManagedProjectDefinition = Omit<ProjectDefinition, "name"> & {
  variables: { managed: true };
};

export default defineRailway(() => {
  const SkynetDB = postgres("SkynetDB", { region: "europe-west4-drams3a" });
  SkynetDB.deploy = { limitOverride: { containers: { cpu: 1, memoryBytes: 1000000000 } } };
  SkynetDB.networking = { privateNetworkEndpoint: "skynetdb" };
  const postgresVolume = volume("postgres-volume", { alerts: { usage: { "100": {}, "80": {}, "95": {} } }, allowOnlineResize: true, region: "europe-west4-drams3a", sizeMB: 5000 });
  const DatasetAPI = service("Dataset API", {
    source: github("datawranglerai/the-skynet-countdown", { branch: "main", checkSuites: false }),
    build: { buildEnvironment: "V3", builder: "RAILPACK", watchPatterns: ["Dockerfile", "/server/**", "package.json", "/scripts/**", "/src/**"] },
    healthcheck: "/health",
    replicas: { "europe-west4-drams3a": 1 },
    deploy: { limitOverride: { containers: { cpu: 1, memoryBytes: 2000000000 } } },
    domains: ["api.skynetcountdown.org"],
    networking: { privateNetworkEndpoint: "the-skynet-countdown" },
    env: {
      CORS_ORIGINS: preserve(),
      DATABASE_CA_CERT: preserve(),
      DATABASE_PRIVATE_HOST: SkynetDB.env.RAILWAY_PRIVATE_DOMAIN,
      DATABASE_URL: preserve(),
    },
  });
  const SkynetDbGatewayState = volume("skynet-db-gateway-state", {
    allowOnlineResize: true,
    region: "europe-west4-drams3a",
    sizeMB: 500,
  });
  const SkynetDbGateway = service("skynet-db-gateway", {
    source: image(tailscaleImage),
    start: startScript(new URL("./scripts/skynet-db-gateway.sh", import.meta.url)),
    replicas: { "europe-west4-drams3a": 1 },
    deploy: { limitOverride: { containers: { cpu: 1, memoryBytes: 2000000000 } } },
    env: {
      TS_AUTHKEY: preserve(),
      TS_AUTH_ONCE: "true",
      TS_DEBUG_MTU: "1230",
      TS_HOSTNAME: "skynet-db-gateway",
      TS_SERVE_CONFIG: "/tmp/tailscale-serve.json",
      TS_STATE_DIR: "/var/lib/tailscale",
      TS_USERSPACE: "true",
    },
    volumeMounts: { "/var/lib/tailscale": SkynetDbGatewayState },
  });

  const projectDefinition: ManagedProjectDefinition = {
    variables: { managed: true },
    resources: [SkynetDB, DatasetAPI, postgresVolume, SkynetDbGateway, SkynetDbGatewayState],
  };

  return project("skynet-countdown", projectDefinition);
});
