import { CLOUD_PDP_URL, isHttpUrl } from '#admin/model/pdp';
import type { ConnectionInput } from '#admin/api/types';
import { useState } from 'react';

interface ConnectionErrors {
  apiKey?: string;
  pdpUrl?: string;
}

/** The two connection fields. An empty PDP URL means the Cloud PDP. */
export function useConnectionForm(initialPdpUrl: string) {
  const [apiKey, setApiKey] = useState('');
  const [pdpUrl, setPdpUrl] = useState(initialPdpUrl);
  const [errors, setErrors] = useState<ConnectionErrors>({});

  /** Returns the values to send, or null after showing what to correct. */
  const validate = (): ConnectionInput | null => {
    const input = { apiKey: apiKey.trim(), pdpUrl: pdpUrl.trim() || CLOUD_PDP_URL };
    const problems: ConnectionErrors = {};
    if (!input.apiKey) problems.apiKey = 'Enter an API key.';
    if (!isHttpUrl(input.pdpUrl)) {
      problems.pdpUrl = 'Enter a URL that starts with http:// or https://.';
    }
    setErrors(problems);
    return problems.apiKey || problems.pdpUrl ? null : input;
  };

  const reset = () => {
    setApiKey('');
    setPdpUrl(initialPdpUrl);
    setErrors({});
  };

  return {
    apiKey,
    setApiKey,
    pdpUrl,
    setPdpUrl,
    errors,
    validate,
    reset,
    isDirty: apiKey !== '' || pdpUrl !== initialPdpUrl,
  };
}

export type ConnectionForm = ReturnType<typeof useConnectionForm>;
