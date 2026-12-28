import React from 'react';
import { QesApi, QesApiError } from '../src/lib/api';
import { CeremonyError, prepareCeremony, signCeremony, type PreparedCeremony } from '../src/lib/ceremony';
import { downloadPdf, previewPdf, savePdf, sharePdf } from '../src/lib/pdfShare';
import { sha256Hex } from '../src/lib/preparedDocument';
import { resolveWorkflowOrigin, trustServer } from '../src/lib/trustedServers';
import { preparedPdf } from './helpers/preparedPdf';
import SignScreen from '../app/sign';

let mockParams: Record<string, string> = { token: 'tok', flow: 'pdf' };
const mockStorage = {};
const mockDataStorage = {};
const { create, act } = require('react-test-renderer');
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => mockParams,
  useFocusEffect: () => {},
  router: { replace: jest.fn(), dismissTo: jest.fn(), back: jest.fn(), canGoBack: () => false },
}));
jest.mock('../src/lib/platform', () => ({
  platformVaultDeps: () => ({ storage: mockStorage, dataStorage: mockDataStorage }),
  appVersion: () => '1.3.9',
}));
jest.mock('../src/lib/pdfShare', () => ({
  ...jest.requireActual('../src/lib/pdfShare'),
  sharePdf: jest.fn(),
  loadSaveFolder: jest.fn().mockResolvedValue(null),
  downloadPdf: jest.fn(),
  previewPdf: jest.fn().mockResolvedValue(undefined),
  savePdf: jest.fn(),
  openPdf: jest.fn(),
}));
jest.mock('../src/lib/signingOrigin', () => ({
  ...jest.requireActual('../src/lib/signingOrigin'), resolveSigningOrigin: async () => 'https://server',
}));
jest.mock('../src/lib/trustedServers', () => ({
  ...jest.requireActual('../src/lib/trustedServers'),
  resolveWorkflowOrigin: jest.fn(),
  trustServer: jest.fn(),
}));
jest.mock('../src/lib/pdfApi', () => ({
  ...jest.requireActual('../src/lib/pdfApi'),
  loadPdfApiSettings: async () => ({ serverUrl: 'https://server', apiToken: 'token' }),
}));
jest.mock('../src/lib/ceremony', () => ({
  ...jest.requireActual('../src/lib/ceremony'), prepareCeremony: jest.fn(), signCeremony: jest.fn(),
}));
jest.mock('../src/lib/crypto/vault', () => ({
  ...jest.requireActual('../src/lib/crypto/vault'),
  hasCertificate: jest.fn().mockResolvedValue(true),
}));

function mockRouter() {
  return jest.requireMock('expo-router').router as {
    dismissTo: jest.Mock;
    replace: jest.Mock;
  };
}

const fixture = preparedPdf('sha256');
const preparedDocument = {
  dataToSign: Uint8Array.from(Buffer.from(fixture.prepared.data_to_sign, 'base64')),
  digest: fixture.prepared.document_digest,
  byteRange: fixture.prepared.byte_range,
};
const ceremony: PreparedCeremony = {
  document: fixture.bytes,
  prepared: preparedDocument,
  identity: fixture.identity,
  keyLocation: 'phone_keystore',
  sign: jest.fn().mockResolvedValue(new Uint8Array([1, 2, 3])),
  finalize: jest.fn().mockResolvedValue(undefined),
};

beforeEach(() => {
  mockParams = { token: 'tok', flow: 'pdf' };
  jest.spyOn(QesApi.prototype, 'getSession').mockResolvedValue({
    state: 'app_opened', session_id: 1, submitter_id: 42, provider: 'app', document_name: 'Contract', signer_name: 'Signer',
    hash_algorithm: 'sha256', level_required: 'ades', requires_certificate: true, server_url: 'https://server', expires_at: null,
  });
  jest.spyOn(QesApi.prototype, 'getDocument').mockResolvedValue(fixture.bytes);
  jest.mocked(downloadPdf).mockResolvedValue({
    uri: 'file:///cache/contract-signed.pdf',
    bytes: async () => fixture.bytes,
  } as never);
  jest.mocked(prepareCeremony).mockResolvedValue({ kind: 'prepared', ceremony });
  jest.mocked(signCeremony).mockResolvedValue({
    completed: {
      state: 'completed', session_id: 1, submitter_id: 42, level: 'ades',
      document_digest: fixture.prepared.document_digest, signed_pdf_sha256: 'hash',
      final_pdf_sha256: sha256Hex(fixture.bytes),
    },
    level: 'ades', keyLocation: 'phone_keystore', biometricPrompts: 1, documentDigest: fixture.prepared.document_digest,
  });
});

async function prepareOnScreen(screen: ReturnType<typeof create>) {
  await act(async () => { await screen.root.findByProps({ title: 'Zobrazit dokument' }).props.onPress(); });
}

async function signOnScreen(screen: ReturnType<typeof create>) {
  await prepareOnScreen(screen);
  await act(async () => { await screen.root.findByProps({ title: 'Podepsat dokument' }).props.onPress(); });
}
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

it('offers retry when the initial session load times out', async () => {
  jest.spyOn(QesApi.prototype, 'getSession')
    .mockRejectedValueOnce(new QesApiError(408, 'timeout'));
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });

  expect(JSON.stringify(screen.toJSON())).toContain('Operace trvala příliš dlouho');
  await act(async () => { screen.root.findByProps({ title: 'Zkusit znovu' }).props.onPress(); });
  await act(async () => {});

  expect(screen.root.findByProps({ title: 'Zobrazit dokument' })).toBeTruthy();
  await act(async () => screen.unmount());
});

it('offers retry after a network error during the ceremony', async () => {
  jest.mocked(signCeremony).mockRejectedValueOnce(new QesApiError(408, 'timeout'));
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await signOnScreen(screen);

  expect(JSON.stringify(screen.toJSON())).toContain('Operace trvala příliš dlouho');
  await act(async () => { screen.root.findByProps({ title: 'Zkusit znovu' }).props.onPress(); });
  await act(async () => {});

  expect(prepareCeremony).toHaveBeenCalledTimes(2);
  await act(async () => screen.unmount());
});

it('aborts the session when the user cancels before loading the document', async () => {
  const abort = jest.spyOn(QesApi.prototype, 'postAbort').mockResolvedValue({ state: 'cancelled' });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });

  await act(async () => { await screen.root.findByProps({ title: 'Zrušit' }).props.onPress(); });

  expect(abort).toHaveBeenCalledWith('user_cancelled');
  expect(prepareCeremony).not.toHaveBeenCalled();
  await act(async () => screen.unmount());
});

it('offers saving retry after a signature and retries only submission completion', async () => {
  const complete = jest.spyOn(QesApi.prototype, 'completeSubmission')
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ state: 'completed', submitter_id: 42, completed: true });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await signOnScreen(screen);
  expect(screen.root.findByProps({ title: 'Dokončit uložení' })).toBeTruthy();
  expect(screen.root.findAllByProps({ title: 'Stáhnout' })).toHaveLength(0);
  await act(async () => { await screen.root.findByProps({ title: 'Dokončit uložení' }).props.onPress(); });
  expect(screen.root.findByProps({ title: 'Stáhnout' })).toBeTruthy();
  expect(complete).toHaveBeenCalledTimes(2);
  expect(complete).toHaveBeenLastCalledWith();
  expect(prepareCeremony).toHaveBeenCalledTimes(1);
  expect(prepareCeremony).toHaveBeenCalledWith(
    expect.objectContaining({ configuration: expect.objectContaining({ hasKey: true }) }),
    'ades',
  );
  expect(signCeremony).toHaveBeenCalledTimes(1);
  await act(async () => screen.unmount());
});

it('does not offer a completion retry when the submission is no longer active', async () => {
  jest.spyOn(QesApi.prototype, 'completeSubmission')
    .mockRejectedValue(new QesApiError(410, 'form_not_active'));
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await signOnScreen(screen);

  expect(JSON.stringify(screen.toJSON())).toContain('Dokument už není aktivní');
  expect(screen.root.findAllByProps({ title: 'Dokončit uložení' })).toHaveLength(0);
  expect(screen.root.findByProps({ title: 'Zavřít' })).toBeTruthy();
  await act(async () => screen.unmount());
});

it('offers check again when the server is still completing', async () => {
  jest.mocked(signCeremony).mockRejectedValueOnce(new CeremonyError('server_pending'));
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await signOnScreen(screen);
  expect(screen.root.findByProps({ title: 'Zkontrolovat znovu' })).toBeTruthy();

  jest.mocked(QesApi.prototype.getSession).mockResolvedValueOnce({
    state: 'completed', session_id: 1, submitter_id: 42, level: 'ades',
    document_digest: fixture.prepared.document_digest, signed_pdf_sha256: 'hash',
  });
  jest.spyOn(QesApi.prototype, 'completeSubmission')
    .mockResolvedValue({ state: 'completed', submitter_id: 42, completed: true });
  await act(async () => { await screen.root.findByProps({ title: 'Zkontrolovat znovu' }).props.onPress(); });
  await act(async () => {});
  expect(screen.root.findByProps({ title: 'Stáhnout' })).toBeTruthy();
  await act(async () => screen.unmount());
});

it.each([
  'not_trusted', 'revoked', 'qes_required_qscd', 'level_mismatch',
  'not_qualified', 'unsupported_key', 'invalid_certificate',
])('shows a terminal error without setup for %s', async (code) => {
  jest.mocked(prepareCeremony).mockRejectedValueOnce(new CeremonyError(code));
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await prepareOnScreen(screen);

  expect(screen.root.findByProps({ title: 'Zavřít' })).toBeTruthy();
  expect(screen.root.findAllByProps({ title: 'Nastavit podepisování' })).toHaveLength(0);
  await act(async () => screen.unmount());
});

it.each([
  'certificate_missing', 'certificate_expired', 'vault_decrypt_failed',
  'key_invalidated', 'no_signer', 'needs_qes_key', 'unsupported_certificate',
])('offers setup for a recoverable %s error', async (code) => {
  jest.mocked(prepareCeremony).mockRejectedValueOnce(new CeremonyError(code));
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await prepareOnScreen(screen);

  expect(screen.root.findByProps({ title: 'Nastavit podepisování' })).toBeTruthy();
  await act(async () => screen.unmount());
});

it('opens a completed link directly as success and finishes only saving', async () => {
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'completed', session_id: 1, submitter_id: 42, level: 'ades', document_digest: 'digest', signed_pdf_sha256: 'hash',
  });
  const complete = jest.spyOn(QesApi.prototype, 'completeSubmission')
    .mockResolvedValue({ state: 'completed', submitter_id: 42, completed: true });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  expect(screen.root.findByProps({ title: 'Stáhnout' })).toBeTruthy();
  expect(complete).toHaveBeenCalledTimes(1);
  expect(prepareCeremony).not.toHaveBeenCalled();
  await act(async () => screen.unmount());
});

it.each([false, true])('recovers an already completed submission (reopen: %s) and shares its PDF', async (reopen) => {
  if (reopen) {
    jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
      state: 'completed', session_id: 1, submitter_id: 42, level: 'ades', document_digest: 'digest', signed_pdf_sha256: 'hash',
      final_pdf_sha256: sha256Hex(fixture.bytes),
    });
  }
  const documentsResponse = new Response(JSON.stringify({ documents: [{ name: 'contract', url: 'https://server/final.pdf' }] }));
  Object.defineProperty(documentsResponse, 'url', { value: 'https://server/api/submitters/42' });
  const fetchMock = jest.spyOn(global, 'fetch').mockResolvedValueOnce(documentsResponse);
  const complete = jest.spyOn(QesApi.prototype, 'completeSubmission');
  if (!reopen) complete.mockRejectedValueOnce(new Error('response lost'));
  complete.mockResolvedValue({ state: 'completed', submitter_id: 42, completed: true });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  if (!reopen) {
    await signOnScreen(screen);
    expect(screen.root.findAllByProps({ title: 'Stáhnout' })).toHaveLength(0);
    await act(async () => { await screen.root.findByProps({ title: 'Dokončit uložení' }).props.onPress(); });
  }
  expect(screen.root.findAllByProps({ title: 'Dokončit uložení' })).toHaveLength(0);
  expect(JSON.stringify(screen.toJSON())).toContain('Podepsáno (');
  expect(JSON.stringify(screen.toJSON())).not.toContain('already completed');
  expect(JSON.stringify(screen.toJSON())).not.toContain('Chyba připojení');
  await act(async () => { await screen.root.findByProps({ title: 'Sdílet' }).props.onPress(); });
  expect(sharePdf).toHaveBeenCalledWith(expect.objectContaining({ uri: 'file:///cache/contract-signed.pdf' }));
  expect(complete).toHaveBeenCalledTimes(reopen ? 1 : 2);
  expect(prepareCeremony).toHaveBeenCalledTimes(reopen ? 0 : 1);
  expect(signCeremony).toHaveBeenCalledTimes(reopen ? 0 : 1);
  expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)).toEqual([
    'GET https://server/api/submitters/42',
  ]);
  expect(downloadPdf).toHaveBeenCalledWith('https://server/final.pdf', expect.stringContaining('-signed.pdf'));
  await act(async () => screen.unmount());
});

it('strips path components from a hostile document_name before downloading', async () => {
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'app_opened', session_id: 1, submitter_id: 42, provider: 'app', document_name: '../../files/evil', signer_name: 'Signer',
    hash_algorithm: 'sha256', level_required: 'ades', requires_certificate: true, server_url: 'https://server', expires_at: null,
  });
  const documentsResponse = new Response(JSON.stringify({ documents: [{ name: 'evil', url: 'https://server/final.pdf' }] }));
  Object.defineProperty(documentsResponse, 'url', { value: 'https://server/api/submitters/42' });
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(documentsResponse);
  jest.spyOn(QesApi.prototype, 'completeSubmission')
    .mockResolvedValue({ state: 'completed', submitter_id: 42, completed: true });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await signOnScreen(screen);
  await act(async () => { await screen.root.findByProps({ title: 'Sdílet' }).props.onPress(); });
  expect(downloadPdf).toHaveBeenCalledWith('https://server/final.pdf', 'evil-signed.pdf');
  await act(async () => screen.unmount());
});

it('refuses to save a completed PDF without the server hash', async () => {
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'completed', session_id: 1, submitter_id: 42, level: 'ades', document_digest: 'digest', signed_pdf_sha256: 'hash',
  });
  const documentsResponse = new Response(JSON.stringify({ documents: [{ name: 'contract', url: 'https://server/final.pdf' }] }));
  Object.defineProperty(documentsResponse, 'url', { value: 'https://server/api/submitters/42' });
  jest.spyOn(global, 'fetch').mockResolvedValueOnce(documentsResponse);
  jest.spyOn(QesApi.prototype, 'completeSubmission')
    .mockResolvedValue({ state: 'completed', submitter_id: 42, completed: true });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });
  await act(async () => { await screen.root.findByProps({ title: 'Stáhnout' }).props.onPress(); });
  expect(savePdf).not.toHaveBeenCalled();
  expect(JSON.stringify(screen.toJSON())).toContain('nelze potvrdit jako dokument');
  await act(async () => screen.unmount());
});

it('asks for TOFU before sending a workflow token to an unknown server', async () => {
  mockParams = { token: 'tok', server: 'https://new.test' };
  jest.mocked(resolveWorkflowOrigin).mockResolvedValue({
    origin: 'https://new.test', trusted: false,
  });
  jest.mocked(trustServer).mockResolvedValue({
    origin: 'https://new.test', approvedAt: '2026-10-28T00:00:00Z',
  });
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'app_opened', session_id: 1, submitter_id: 42, provider: 'app', document_name: 'Contract', signer_name: 'Signer',
    hash_algorithm: 'sha256', level_required: 'ades', requires_certificate: true, server_url: 'https://new.test', expires_at: null,
  });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });

  expect(QesApi.prototype.getSession).not.toHaveBeenCalled();
  expect(JSON.stringify(screen.toJSON())).toContain('https://new.test');
  expect(screen.root.findByProps({ title: 'Důvěřovat a pokračovat' })).toBeTruthy();

  await act(async () => {
    await screen.root.findByProps({ title: 'Důvěřovat a pokračovat' }).props.onPress();
  });

  expect(trustServer).toHaveBeenCalledWith(mockDataStorage, 'https://new.test');
  expect(QesApi.prototype.getSession).toHaveBeenCalledTimes(1);
  expect(screen.root.findByProps({ title: 'Zobrazit dokument' })).toBeTruthy();
  await act(async () => screen.unmount());
});

it('reads the trusted server list from data storage', async () => {
  mockParams = { token: 'tok', server: 'https://new.test' };
  jest.mocked(resolveWorkflowOrigin).mockResolvedValue({
    origin: 'https://new.test', trusted: true,
  });
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'app_opened', session_id: 1, submitter_id: 42, provider: 'app', document_name: 'Contract', signer_name: 'Signer',
    hash_algorithm: 'sha256', level_required: 'ades', requires_certificate: true, server_url: 'https://new.test', expires_at: null,
  });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });

  expect(resolveWorkflowOrigin).toHaveBeenCalledWith(mockDataStorage, 'https://new.test');
  await act(async () => screen.unmount());
});

it('leaves the signing flow to the existing home screen', async () => {
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'completed', session_id: 1, submitter_id: 42, level: 'ades', document_digest: 'digest', signed_pdf_sha256: 'hash',
  });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });

  await act(async () => { await screen.root.findByProps({ title: 'Zavřít' }).props.onPress(); });

  expect(mockRouter().dismissTo).toHaveBeenCalledWith('/');
  await act(async () => screen.unmount());
});

it('rejects a workflow server that claims a different origin in the payload', async () => {
  mockParams = { token: 'tok', server: 'https://new.test' };
  jest.mocked(resolveWorkflowOrigin).mockResolvedValue({
    origin: 'https://new.test', trusted: true,
  });
  jest.mocked(QesApi.prototype.getSession).mockResolvedValue({
    state: 'app_opened', session_id: 1, submitter_id: 42, provider: 'app', document_name: 'Contract', signer_name: 'Signer',
    hash_algorithm: 'sha256', level_required: 'ades', requires_certificate: true, server_url: 'https://other.test', expires_at: null,
  });
  let screen: ReturnType<typeof create>;
  await act(async () => { screen = create(React.createElement(SignScreen)); });

  expect(JSON.stringify(screen.toJSON())).toContain('Odkaz vede na jiný server');
  expect(screen.root.findAllByProps({ title: 'Zobrazit dokument' })).toHaveLength(0);
  expect(prepareCeremony).not.toHaveBeenCalled();
  await act(async () => screen.unmount());
});
