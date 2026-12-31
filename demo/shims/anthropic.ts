/** The scripted model replaces the API client, so nothing here is ever constructed or matched. */
class Never extends Error {}
export default class Anthropic {
  static APIError = Never;
  static APIUserAbortError = Never;
  static APIConnectionError = Never;
  static AuthenticationError = Never;
  static PermissionDeniedError = Never;
  static RateLimitError = Never;
  static BadRequestError = Never;
  static NotFoundError = Never;
  static InternalServerError = Never;
}
