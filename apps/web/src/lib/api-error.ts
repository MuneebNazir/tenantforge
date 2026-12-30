import { errorResponseSchema } from '@tenantforge/shared';

/** Used when there was no answer, or not one from the API. */
export const UNREACHABLE = 'UNREACHABLE';

/** A request the API refused or could not answer. */
export class ApiError extends Error {
  override readonly name = 'ApiError';
  /**
   * Next.js hides the message of an error from a server component, but sends its digest to the error
   * page. That needs no more than the status.
   */
  readonly digest: string;

  constructor(
    /** 0 if there was no response. */
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.digest = `api:${status}`;
  }
}

export const unreachable = () =>
  new ApiError(0, UNREACHABLE, 'The server could not be reached. Check your connection and try again.');

/** Reads the API's error shape. Anything else, such as an error page of a proxy, gets a plain text. */
export async function apiErrorFrom(response: Response): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => null);
  const parsed = errorResponseSchema.safeParse(body);
  if (!parsed.success) {
    return new ApiError(response.status, UNREACHABLE, describeStatus(response.status));
  }
  const { code, message } = parsed.data.error;
  return new ApiError(response.status, code, MESSAGES[code] ?? sentence(message));
}

/** Where the API's own message is not clear enough for someone who uses the dashboard. */
const MESSAGES: Record<string, string> = {
  PERMISSION_DENIED: 'Your role does not allow this. It may have changed: reload the page.',
  NO_MEMBERSHIP: 'You are no longer a member of this workspace.',
  INVALID_CREDENTIALS: 'Wrong email or password.',
  MEMBER_NOT_FOUND: 'This person is no longer a member.',
  LAST_OWNER: 'A workspace needs at least one owner. Make someone else an owner first.',
  API_KEY_ALREADY_ROTATED: 'This key was already rotated. Use the key that replaced it.',
  INTERNAL_SERVER_ERROR: 'Something went wrong on the server. Try again.',
};

/** For when only the status is known. */
export function describeStatus(status: number): string {
  switch (status) {
    case 403:
      return 'Your role does not allow this.';
    case 404:
      return 'This does not exist, or not any more.';
    case 409:
      return 'This has changed in the meantime. Reload the page and try again.';
    case 410:
      return 'This is no longer available.';
    case 429:
      return 'Too many requests. Wait a minute and try again.';
    case 503:
      return 'This service is not available right now. Try again soon.';
    default:
      return 'The server did not answer as expected. Try again soon.';
  }
}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong. Try again.';

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
