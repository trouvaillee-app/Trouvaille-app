import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

export const AppleCredential = registerPlugin<{
  checkCredential(options: { subject: string }): Promise<{ revoked: boolean }>;
  addListener(event: "credentialsRevoked", listener: () => void): Promise<PluginListenerHandle>;
}>("TrouvailleAppleAccount");
