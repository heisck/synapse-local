import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { detectProviderCli, findProviderCli } from "@/lib/providers/detect-installed-provider-clis";
import { invalidateProviderModelsCache } from "@/lib/providers/list-provider-models";
import { findProviderCommandProblem, saveProviderCommand } from "@/lib/settings/provider-command-settings";

/**
 * PUT { providerId, command } saves how the user starts that CLI, after checking `<command> --version` works.
 * PUT { providerId, command: null } goes back to the default command.
 */
export async function PUT(request: Request) {
  const refused = refuseCrossSiteRequest(request, "ProviderCommandRoute");
  if (refused) return refused;

  const body = (await request.json().catch(() => null)) as { providerId?: unknown; command?: unknown } | null;
  const cli = findProviderCli(typeof body?.providerId === "string" ? body.providerId : "");
  if (!cli) return Response.json({ error: "Unknown providerId." }, { status: 400 });

  if (body?.command === null) {
    await saveProviderCommand(cli.id, null);
    await invalidateProviderModelsCache(cli.id);
    return Response.json({ provider: await detectProviderCli(cli, cli.defaultCommand) });
  }

  const problem = findProviderCommandProblem(body?.command);
  if (problem) return Response.json({ error: problem }, { status: 400 });
  const command = body!.command as string;

  const detected = await detectProviderCli(cli, command);
  if (!detected.installed || !detected.version) {
    const error = detected.problem
      ?? `\`${command}\` was not found. If it is a shell alias, run \`type ${command}\` in your terminal and paste the full path it points to.`;
    return Response.json({ error, provider: detected }, { status: 400 });
  }

  await saveProviderCommand(cli.id, command);
  await invalidateProviderModelsCache(cli.id);
  return Response.json({ provider: detected });
}
