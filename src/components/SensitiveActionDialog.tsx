import { useEffect, useRef, useState } from "react";
import { Button, Dialog, Text } from "@radix-ui/themes";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { CredentialPurpose } from "@komari/proto/komari/credential/v1/credential_pb";
import TrustedCredentialVerification from "@/components/TrustedCredentialVerification";
import { credentialActionResource } from "@/utils/credentialAction";
import { clearSudo, grantOptimisticSudo, isStrictFreshAction, isStrictFreshRequiredError, isSudoActive, isSudoFallbackAuthError } from "@/utils/sudoState";

export type SensitiveAction = {
  action: string;
  targets: string[];
  resource?: string;
  title: string;
  execute: (authorizationToken: string, signal: AbortSignal) => Promise<void>;
};

// Mount inside the action's owning screen/dialog so existing modal focus and
// cancellation stay local. The request captures the reviewed target at click.
export default function SensitiveActionDialog({ request, onClose }: { request: SensitiveAction | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<{ request: SensitiveAction; resource: string }>();
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"idle" | "auto" | "prompt">("idle");
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!request) {
      setScope(undefined);
      setError("");
      setMode("idle");
      return;
    }
    const controller = new AbortController();
    let active = true;
    setScope(undefined);
    setError("");

    const startPrompt = () => {
      if (!active) return;
      setMode("prompt");
      const resolveResource = request.resource
        ? Promise.resolve(request.resource)
        : credentialActionResource(request.action, request.targets);
      void resolveResource
        .then((resource) => {
          if (active) setScope({ request, resource });
        })
        .catch((reason: unknown) => {
          if (active) setError(reason instanceof Error ? reason.message : "Unable to prepare verification");
        });
    };

    if (!isStrictFreshAction(request.action, request.resource) && isSudoActive()) {
      setMode("auto");
      void request.execute("", controller.signal)
        .then(() => {
          if (active && !controller.signal.aborted) onCloseRef.current();
        })
        .catch((reason: unknown) => {
          if (!active || controller.signal.aborted) return;
          if (isSudoFallbackAuthError(reason)) {
            if (!isStrictFreshRequiredError(reason)) {
              clearSudo();
            }
            startPrompt();
            return;
          }
          const message = reason instanceof Error ? reason.message : String(reason ?? "Operation failed");
          toast.error(message);
          onCloseRef.current();
        });
    } else {
      startPrompt();
    }

    return () => {
      active = false;
      controller.abort();
    };
  }, [request]);

  return (
    <Dialog.Root open={Boolean(request) && mode === "prompt"} onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Content maxWidth="440px">
        <Dialog.Title style={{ overflowWrap: "anywhere" }}>{request?.title ?? t("login.two_factor")}</Dialog.Title>
        <Dialog.Description>{t("login.two_factor")}</Dialog.Description>
        {error && <Text role="alert" color="red">{error}</Text>}
        {scope && scope.request === request && (
          <TrustedCredentialVerification
            key={scope.resource}
            purpose={CredentialPurpose.SENSITIVE_OPERATION}
            resource={scope.resource}
            onAuthorized={async (token, signal) => {
              await scope.request.execute(token, signal);
              grantOptimisticSudo();
              if (!signal.aborted) onClose();
            }}
          />
        )}
        <Button type="button" variant="soft" className="mt-3" onClick={onClose}>{t("common.cancel")}</Button>
      </Dialog.Content>
    </Dialog.Root>
  );
}
