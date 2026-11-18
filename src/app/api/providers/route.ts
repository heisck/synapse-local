import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { detectInstalledProviderClis } from "@/lib/providers/detect-installed-provider-clis";
import { refreshProviderModelsIfVersionChanged } from "@/lib/providers/list-provider-models";
import { loadProviderCommands } from "@/lib/settings/provider-command-settings";

/** Every supported provider: the command used, whether it runs, and its version. */
export async function GET(request: Request) {
  const refused = refuseCrossSiteRequest(request, "ProvidersRoute");
  if (refused) return refused;
  const providers = await detectInstalledProviderClis(await loadProviderCommands());
  for (const provider of providers) {
    if (provider.installed) {
      refreshProviderModelsIfVersionChanged(provider.id, provider.command, provider.version);
    }
  }
  return Response.json({ providers });
}
