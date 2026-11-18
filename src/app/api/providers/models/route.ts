import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { findProviderCli, resolveProviderCommand } from "@/lib/providers/detect-installed-provider-clis";
import { listProviderModels } from "@/lib/providers/list-provider-models";
import { loadProviderCommands } from "@/lib/settings/provider-command-settings";

/** GET /api/providers/models?providerId=antigravity → the models to offer, or null when unknown. */
export async function GET(request: Request) {
  const refused = refuseCrossSiteRequest(request, "ProviderModelsRoute");
  if (refused) return refused;

  const url = new URL(request.url);
  const cli = findProviderCli(url.searchParams.get("providerId") ?? "");
  if (!cli) return Response.json({ error: "Unknown providerId." }, { status: 400 });
  const command = resolveProviderCommand(cli.id, await loadProviderCommands());
  const forceRefresh = url.searchParams.get("refresh") === "1";
  return Response.json({ providerId: cli.id, modelList: await listProviderModels(cli.id, command, { forceRefresh }) });
}
