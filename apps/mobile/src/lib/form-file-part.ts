import { File } from 'expo-file-system';

/**
 * A local file as a multipart form part.
 *
 * Since SDK 56 the global `fetch` is `expo/fetch`, which can't send React
 * Native's `{ uri, name, type }` file parts (it throws "Unsupported
 * FormDataPart implementation"). It sends a part that has `bytes()`, naming it
 * by `name` and typing it by `type`; the file is read only when the request is
 * built. If the app ever opts back into React Native's fetch
 * (`EXPO_PUBLIC_USE_RN_FETCH`), this must go back to a `{ uri }` part.
 */
export function formFilePart(file: { uri: string; name: string; type: string }): Blob {
  const part = { name: file.name, type: file.type, bytes: () => new File(file.uri).bytes() };
  // FormData's DOM typing only takes a Blob; expo/fetch reads the part's
  // name, type and bytes().
  return part as unknown as Blob;
}
