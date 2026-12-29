import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button, Card, Flex, Heading } from "@radix-ui/themes";
import { ShieldCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CredentialPurpose } from "@komari/proto/komari/credential/v1/credential_pb";
import TrustedCredentialVerification from "@/components/TrustedCredentialVerification";
import { AdminRouteFallback } from "@/components/admin/AdminLoading";
import { credentialHeader } from "@/api/connect/trustedCredential";
import {
  clearSudo,
  getSudoExpiresAt,
  grantOptimisticSudo,
  isSudoActive,
  markGateVerified,
  subscribeSudoState,
  type TwoFactorGateEndpoint,
} from "@/utils/sudoState";

export default function AccountTwoFactorGate({ onVerified, endpoint = "/api/admin/2fa/verify" }: {
  onVerified: () => void | Promise<void>;
  endpoint?: TwoFactorGateEndpoint;
}) {
  const { t } = useTranslation();
  const signOn = endpoint === "/api/admin/2fa/sign-on";
  const onVerifiedRef = useRef(onVerified);
  onVerifiedRef.current = onVerified;
  const sudoExpiresAt = useSyncExternalStore(subscribeSudoState, getSudoExpiresAt, getSudoExpiresAt);
  const [mode, setMode] = useState<"checking" | "prompt">(() => (isSudoActive() ? "checking" : "prompt"));

  useEffect(() => {
    if (!isSudoActive()) {
      setMode("prompt");
      return;
    }
    const controller = new AbortController();
    let active = true;
    setMode("checking");
    void fetch(endpoint, { method: "POST", credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!active || controller.signal.aborted) return;
        if (response.ok) {
          markGateVerified(endpoint);
          await onVerifiedRef.current();
          return;
        }
        if (response.status === 401 || response.status === 403) {
          clearSudo();
        }
        setMode("prompt");
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setMode("prompt");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [endpoint, sudoExpiresAt]);

  if (mode === "checking") {
    return <AdminRouteFallback />;
  }

  return <Flex direction="column" align="center" justify="center" className="km-account-2fa-gate w-full min-h-[60vh] p-4">
    <Card size="3" style={{ width: "100%", maxWidth: "28rem" }}>
      <Flex direction="column" gap="4">
        <Flex align="center" gap="3"><ShieldCheck className="size-5" /><Heading size="5">{t("login.two_factor")}</Heading></Flex>
        <TrustedCredentialVerification purpose={signOn ? CredentialPurpose.LOGIN_SETTINGS : CredentialPurpose.SENSITIVE_OPERATION} resource={signOn ? "login-settings:unlock" : "account:entry"} onAuthorized={async (token, signal) => {
          const response = await fetch(endpoint, { method: "POST", credentials: "same-origin", signal, headers: token ? { [credentialHeader]: token } : undefined });
          if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.message || "Verification failed"); }
          grantOptimisticSudo();
          markGateVerified(endpoint);
          await onVerified();
        }} />
        <Button type="button" variant="soft" onClick={() => window.history.back()}>{t("common.cancel")}</Button>
      </Flex>
    </Card>
  </Flex>;
}
