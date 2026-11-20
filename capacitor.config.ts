import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.syntheticae.trouvaille",
  appName: "Trouvaille",
  webDir: "dist",
  backgroundColor: "#0b0b0c",
  ios: {
    contentInset: "never",
    preferredContentMode: "mobile",
  },
  plugins: {
    CapacitorHttp: {
      enabled: false,
    },
  },
};

export default config;
