import { startScript, tailscaleImage } from "../tailscale.ts";
import { defineRailway, image, preserve, project, service, volume } from "railway/iac";

export const partial = "skynet-db-link";

export default defineRailway(() => {
  const SkynetDbLinkState = volume("skynet-db-link-state", {
    allowOnlineResize: true,
    region: "europe-west4-drams3a",
    sizeMB: 500,
  });
  const SkynetDbLink = service("skynet-db-link", {
    source: image(tailscaleImage),
    start: startScript(new URL("../scripts/skynet-db-link.sh", import.meta.url)),
    replicas: { "europe-west4-drams3a": 1 },
    networking: { privateNetworkEndpoint: "skynetdb" },
    env: {
      PORT: "5432",
      TS_AUTHKEY: preserve(),
      TS_AUTH_KEY: preserve(),
      TS_AUTH_ONCE: "true",
      TS_DEBUG_MTU: "1230",
      TS_HOSTNAME: "skynet-n8n",
      TS_STATE_DIR: "/var/lib/tailscale",
      TS_USERSPACE: "true",
    },
    volumeMounts: { "/var/lib/tailscale": SkynetDbLinkState },
  });

  return project("n8n", { resources: [SkynetDbLink, SkynetDbLinkState] });
});
