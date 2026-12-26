import { useEffect, useRef, useState } from "react";
import { Button, Flex, Heading, Text, TextField } from "@radix-ui/themes";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CredentialPurpose } from "@komari/proto/komari/credential/v1/credential_pb";
import type { PasskeySummary } from "@komari/proto/komari/credential/v1/passkey_pb";
import { connectClients } from "@/api/connect/client";
import TrustedCredentialVerification from "@/components/TrustedCredentialVerification";
import { useAccount } from "@/contexts/AccountContext";
import { usePasskeyStatus } from "@/hooks/usePasskeyStatus";
import { registerPasskey } from "@/utils/nativePasskey";

type Action = { kind: "register"; name: string } | { kind: "delete"; id: string };

function formatPasskeyTimestamp(ts?: { seconds: bigint }): string {
  if (!ts) return "";
  const ms = Number(ts.seconds) * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "";
  return new Date(ms).toLocaleString();
}

export default function NativePasskeys() {
  const { t } = useTranslation();
  const { account, refresh } = useAccount();
  const [registeredHere, setRegisteredHere] = useState(false);
  const enabled = usePasskeyStatus(registeredHere ? true : undefined);
  const canRegister = enabled === true || account?.passkey_setup_available === true;
  const [rows, setRows] = useState<PasskeySummary[]>([]);
  const [listed, setListed] = useState(false);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [bootstrap, setBootstrap] = useState<boolean>();
  const [action, setAction] = useState<Action | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!canRegister) return;
    const controller = new AbortController();
    connectClients.credential.getCredentialContacts({}, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) setBootstrap(r.passwordBootstrapAllowed); })
      .catch(() => {});
    return () => { controller.abort(); active.current?.abort(); };
  }, [canRegister]);
  if (enabled === undefined && !canRegister) return null;
  if (!canRegister) {
    return <Flex direction="column" gap="2">
      <Heading size="4">{t("account.passkey.title", "Passkeys")}</Heading>
      <Text size="2" color="gray">{t("account.passkey.unavailable")}</Text>
      {account?.passkey_untrusted_proxy && (
        <Text size="2" color="orange">
          Komari 未信任当前 HTTPS 反代。请在 <Link className="underline" to="/admin/settings/general#trusted-proxies">设置 → 网络接入</Link> 配置直连代理地址并重启。
        </Text>
      )}
    </Flex>;
  }

  async function loadPasskeys() {
    if (active.current) return;
    const abort = new AbortController();
    active.current = abort;
    setMessage("");
    setBusy(true);
    try {
      const result = await connectClients.passkeyManagement.listPasskeys({ authorizationToken: "" }, { signal: abort.signal });
      if (!abort.signal.aborted) {
        setRows(result.passkeys);
        setListed(true);
      }
    } catch (e) {
      if (!abort.signal.aborted) setMessage(e instanceof Error ? e.message : "Failed to load passkeys");
    } finally {
      active.current = null;
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  async function perform(op: Action, token: string, signal: AbortSignal) {
    const client = connectClients.passkeyManagement;
    if (op.kind === "register") {
      const key = await registerPasskey(op.name, token, password, signal);
      setRegisteredHere(true);
      setBootstrap(false); setName(""); setPassword("");
      setRows(old => [...old, key]); setMessage(t("account.passkey.added", "Passkey added"));
      await refresh();
    } else {
      await client.deletePasskey({ credentialId: op.id, authorizationToken: token }, { signal });
      setRows(old => old.filter(k => k.credentialId !== op.id));
      setMessage(t("account.passkey.deleted", "Passkey deleted"));
      await refresh();
    }
    setAction(null);
  }
  async function startRegistration() {
    const op: Action = { kind: "register", name: name.trim() };
    setMessage("");
    if (!bootstrap) { setAction(op); return; }
    if (active.current) return;
    const abort = new AbortController(); active.current = abort; setBusy(true);
    try { await perform(op, "", abort.signal); }
    catch (e) { if (!abort.signal.aborted) setMessage(e instanceof Error ? e.message : "Registration failed"); }
    finally { active.current = null; if (!abort.signal.aborted) setBusy(false); }
  }
  const resource = action?.kind === "delete" ? "passkey:delete:" + action.id
    : "passkey:register:" + (action?.name ?? "");
  return <Flex direction="column" gap="3">
    <Heading size="4">{t("account.passkey.title", "Passkeys")}</Heading>
    {message && <Text role="status">{message}</Text>}
    <TextField.Root aria-label={t("account.passkey.name", "Passkey name")} placeholder={t("account.passkey.name", "Passkey name")} maxLength={80} value={name} disabled={!!action || busy} onChange={e => setName(e.target.value)} />
    {bootstrap && <TextField.Root type="password" autoComplete="current-password" aria-label={t("login.password")} placeholder={t("login.password")} value={password} onChange={e => setPassword(e.target.value)} />}
    {!enabled && account?.passkey_setup_available && <Text size="2" color="gray">{t("account.passkey.first_setup")}</Text>}
    <Flex gap="2"><Button type="button" disabled={bootstrap === undefined || !name.trim() || busy || !!action || (bootstrap && !password)} onClick={() => void startRegistration()}>{t("account.passkey.add", "Add passkey")}</Button>
      {enabled && <Button type="button" variant="soft" disabled={!!action || busy} onClick={() => void loadPasskeys()}>{t("account.passkey.show", "Show passkeys")}</Button>}</Flex>
    {listed && !rows.length && <Text>{t("account.passkey.empty", "No passkeys registered")}</Text>}
    {rows.map(k => {
      const created = formatPasskeyTimestamp(k.createdAt);
      const lastUsed = formatPasskeyTimestamp(k.lastUsedAt);
      return <Flex key={k.credentialId} gap="2" align="center" justify="between">
        <Flex direction="column">
          <Text weight="medium">{k.displayName}</Text>
          {(created || lastUsed) && <Text size="1" color="gray">
            {created ? `${t("account.passkey.created", "Created")}: ${created}` : ""}
            {created && lastUsed ? " · " : ""}
            {lastUsed ? `${t("account.passkey.last_used", "Last used")}: ${lastUsed}` : ""}
          </Text>}
        </Flex>
        <Button variant="soft" color="red" type="button" disabled={!!action || busy} onClick={() => { setMessage(""); setAction({ kind: "delete", id: k.credentialId }); }}>{t("common.delete", "Delete")}</Button>
      </Flex>;
    })}
    {action && <Flex direction="column" gap="2">
      <TrustedCredentialVerification key={resource} purpose={CredentialPurpose.MANAGE_CREDENTIALS} resource={resource} onAuthorized={(token, signal) => perform(action, token, signal)} />
      <Button type="button" variant="soft" onClick={() => setAction(null)}>{t("common.cancel", "Cancel")}</Button>
    </Flex>}
  </Flex>;
}
