import { useEffect, useState } from "react";
import { Button, Code, Dialog, Flex, Text, TextField } from "@radix-ui/themes";
import { useTranslation } from "react-i18next";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";

type Grant = { endpoint: string; ip: string };
type Policy = { digest: string; revision: string; grants: Grant[] };

export default function PluginPrivateNetwork({ short }: { short: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [policy, setPolicy] = useState<Policy>();
  const [refresh, setRefresh] = useState(0);
  const [endpoint, setEndpoint] = useState("");
  const [ip, setIP] = useState("");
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

  const submit = (grant: Grant, remove: boolean) => {
    if (!policy) return;
    const { digest, revision } = policy;
    const execute = async (signal: AbortSignal, token?: string) => {
      const response = await fetch(path, {
        method: "POST", signal, redirect: "error",
        headers: { "Content-Type": "application/json", ...(token ? { "X-Komari-Credential-Authorization": token } : {}) },
        body: JSON.stringify({ digest, revision, grant, remove }),
      });
      if (!response.ok) {
        if (response.status === 409) setRefresh(value => value + 1);
        const result = await response.json().catch(() => null);
        throw new Error(typeof result?.message === "string" ? result.message : t("plugin.egress.save_failed", "Could not update the network grants."));
      }
      if (!remove) {
        setEndpoint("");
        setIP("");
      }
      setRefresh(value => value + 1);
    };
    if (!remove) {
      setAction({
        action: "plugin-egress:add",
        targets: [short, digest, revision, grant.endpoint, grant.ip],
        title: t("plugin.egress.confirm", "Allow {{plugin}} to connect to {{endpoint}} ({{ip}})", { plugin: short, ...grant }),
        execute: (token, signal) => execute(signal, token),
      });
      return;
    }
    setSaving(true);
    void execute(AbortSignal.timeout(10_000))
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setSaving(false));
  };

  return <Dialog.Root open={open} onOpenChange={value => { setOpen(value); if (!value) { setPolicy(undefined); setError(""); } }}>
    <Dialog.Trigger><Button size="1" variant="soft">{t("plugin.egress.title", "Private network")}</Button></Dialog.Trigger>
    <Dialog.Content maxWidth="540px">
      <Dialog.Title>{t("plugin.egress.title", "Private network")}</Dialog.Title>
      <Dialog.Description size="2">{t("plugin.egress.help", "Approve an exact TCP host, port and private destination IP for this package.")}</Dialog.Description>
      {error && <Text role="alert" color="red" size="2">{error}</Text>}
      {policy && <Flex direction="column" gap="3" mt="3">
        {policy.grants.map(grant => <Flex key={`${grant.endpoint}/${grant.ip}`} align="center" justify="between" gap="2">
          <Code style={{ overflowWrap: "anywhere" }}>{grant.endpoint} · {grant.ip}</Code>
          <Button size="1" variant="soft" color="red" disabled={saving || !!action} onClick={() => submit(grant, true)}>
            {t("plugin.package_review.revoke", "Revoke")}
          </Button>
        </Flex>)}
        <form onSubmit={event => { event.preventDefault(); submit({ endpoint: endpoint.trim(), ip: ip.trim() }, false); }}>
          <Flex direction="column" gap="2">
            <label>
              <Text size="2">{t("plugin.egress.endpoint", "Host and port")}</Text>
              <TextField.Root placeholder="gotify.lan:8080" value={endpoint} maxLength={260} onChange={event => setEndpoint(event.target.value)} />
            </label>
            <label>
              <Text size="2">{t("plugin.egress.ip", "Destination IP")}</Text>
              <TextField.Root placeholder="192.168.1.20" value={ip} maxLength={45} onChange={event => setIP(event.target.value)} />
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
