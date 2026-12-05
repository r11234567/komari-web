import { useEffect, useState } from "react";
import { Button, Checkbox, Code, Dialog, Flex, Text, TextField } from "@radix-ui/themes";
import { useTranslation } from "react-i18next";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";

type Grant = { endpoint: string; ip?: string; cidr?: string };
type Policy = { digest: string; revision: string; grants: Grant[]; draft?: Grant[] };
const destination = (grant: Grant) => grant.cidr ?? grant.ip ?? "";
const grantKey = (grant: Grant) => `${grant.endpoint}/${destination(grant)}`;

export default function PluginPrivateNetwork({ short }: { short: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<Policy>();
  const [refresh, setRefresh] = useState(0);
  const [endpoint, setEndpoint] = useState("");
  const [ip, setIP] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [action, setAction] = useState<SensitiveAction | null>(null);
  const path = `/api/admin/plugin-egress/${encodeURIComponent(short)}`;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void fetch(path, { signal: controller.signal, cache: "no-store", redirect: "error" })
      .then(async response => {
        if (response.status === 409) throw new Error(t("plugin.egress.approve_package", "Approve the installed package before adding a network grant."));
        if (!response.ok) throw new Error(t("plugin.egress.load_failed", "Could not load the network grants."));
        const next = await response.json() as Policy;
        if (!controller.signal.aborted) {
          setPolicy(next);
          setError("");
        }
      })
      .catch(cause => { if (!controller.signal.aborted) setError(String(cause.message ?? cause)); });
    return () => controller.abort();
  }, [open, path, refresh, t]);

  const submit = async (grants: Grant[], remove: boolean) => {
    if (!policy) return;
    const { digest, revision } = policy;
    const send = async (approved: Grant[], signal: AbortSignal, token?: string, preview = false) => {
      const response = await fetch(path, {
        method: "POST", signal, redirect: "error",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Komari-Credential-Authorization": token } : {}) },
        body: JSON.stringify({ digest, revision, grants: approved, remove, preview }),
      });
      if (!response.ok) {
        if (response.status === 409) setRefresh(value => value + 1);
        const result = await response.json().catch(() => null);
        throw new Error(typeof result?.message === "string" ? result.message : t("plugin.egress.save_failed", "Could not update the network grants."));
      }
      return response;
    };
    const execute = async (approved: Grant[], signal: AbortSignal, token?: string) => {
      await send(approved, signal, token);
      if (!remove) {
        setEndpoint("");
        setIP("");
        setSelected(previous => previous.filter(key => !approved.some(grant => grantKey(grant) === key)));
      }
      setRefresh(value => value + 1);
    };
    setSaving(true);
    setError("");
    try {
      const signal = AbortSignal.timeout(10_000);
      if (remove) {
        await execute(grants, signal);
      } else {
        const preview = await send(grants, signal, undefined, true);
        const approved = await preview.json() as Grant[];
        const summary = approved.map(grant => `${grant.endpoint} (${destination(grant)})`).join(", ");
        setAction({
          action: "plugin-egress:add",
          targets: [short, digest, revision, ...approved.flatMap(grant => [grant.endpoint, destination(grant)])],
          title: t("plugin.egress.confirm", "Allow {{plugin}} to connect to {{endpoint}}", { plugin: short, endpoint: summary }),
          execute: (token, responseSignal) => execute(approved, responseSignal, token),
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  const draft = policy?.draft ?? [];
  return <Dialog.Root open={open} onOpenChange={value => { setOpen(value); if (!value) { setPolicy(undefined); setError(""); setSelected([]); } }}>
    <Dialog.Trigger><Button size="1" variant="soft">{t("plugin.egress.title", "Private network")}</Button></Dialog.Trigger>
    <Dialog.Content maxWidth="540px">
      <Dialog.Title>{t("plugin.egress.title", "Private network")}</Dialog.Title>
      <Dialog.Description size="2">{t("plugin.egress.destination_help", "Approve a TCP host and port with an exact IP or a private network range for this package.")}</Dialog.Description>
      {error && <Text role="alert" color="red" size="2">{error}</Text>}
      {policy && <Flex direction="column" gap="3" mt="3">
        {policy.grants.map(grant => <Flex key={grantKey(grant)} align="center" justify="between" gap="2">
          <Code style={{ overflowWrap: "anywhere" }}>{grant.endpoint} · {destination(grant)}</Code>
          <Button size="1" variant="soft" color="red" disabled={saving || !!action} onClick={() => void submit([grant], true)}>
            {t("plugin.package_review.revoke", "Revoke")}
          </Button>
        </Flex>)}
        {draft.length > 0 && <Flex direction="column" gap="2">
          <Text size="2" weight="medium">{t("plugin.egress.previous_destinations", "Destinations from the previous package")}</Text>
          {draft.map(grant => {
            const key = grantKey(grant);
            return <Flex key={key} asChild gap="2" align="center">
              <label><Checkbox checked={selected.includes(key)} disabled={saving || !!action}
                onCheckedChange={checked => setSelected(previous => checked ? [...previous, key] : previous.filter(entry => entry !== key))} />
              <Code style={{ overflowWrap: "anywhere" }}>{grant.endpoint} · {destination(grant)}</Code></label>
            </Flex>;
          })}
          <Button size="1" variant="soft" disabled={saving || !!action || selected.length === 0}
            onClick={() => void submit(draft.filter(grant => selected.includes(grantKey(grant))), false)}>
            {t("plugin.egress.approve_selected", "Approve selected destinations")}
          </Button>
        </Flex>}
        <form onSubmit={event => {
          event.preventDefault();
          const value = ip.trim();
          void submit([{ endpoint: endpoint.trim(), ...(value.includes("/") ? { cidr: value } : { ip: value }) }], false);
        }}>
          <Flex direction="column" gap="2">
            <label>
              <Text size="2">{t("plugin.egress.endpoint", "Host and port")}</Text>
              <TextField.Root placeholder="gotify.lan:8080" value={endpoint} maxLength={260} onChange={event => setEndpoint(event.target.value)} />
            </label>
            <label>
              <Text size="2">{t("plugin.egress.destination", "Destination IP or private CIDR")}</Text>
              <TextField.Root placeholder="192.168.1.20 / 172.18.0.0/24" value={ip} maxLength={49} onChange={event => setIP(event.target.value)} />
            </label>
            <Button type="submit" disabled={saving || !!action || !endpoint.trim() || !ip.trim()}>{t("common.save", "Save")}</Button>
          </Flex>
        </form>
      </Flex>}
      <Flex justify="end" mt="4"><Dialog.Close><Button variant="soft">{t("common.close", "Close")}</Button></Dialog.Close></Flex>
      <SensitiveActionDialog request={action} onClose={() => setAction(null)} />
    </Dialog.Content>
  </Dialog.Root>;
}
