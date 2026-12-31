/** Client side: turns a failed request into a message the reader can act on. */

/** JSON body of an API response. A proxy or a restarting server answers with HTML, whose parse error tells nobody anything. */
export async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error; // an abort or a dropped connection while reading the body
    // Callers retry a 502 by its status, as they do when the body is JSON.
    throw Object.assign(new Error(`Máy chủ trả về dữ liệu không đọc được (HTTP ${response.status}).`), { status: response.status });
  }
}

/** Chrome, Firefox and Safari each word a request that got no answer in their own English way. */
const NO_ANSWER = /^(Failed to fetch|NetworkError|Load failed)/i;

export function getRequestErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  return error instanceof TypeError && NO_ANSWER.test(error.message)
    ? 'Không kết nối được máy chủ. Kiểm tra máy chủ hoặc mạng rồi thử lại.'
    : error.message;
}
