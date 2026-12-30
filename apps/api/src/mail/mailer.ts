export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** How the API sends email. A class rather than an interface, so Nest can inject it. */
export abstract class Mailer {
  /** Resolves once the mail server has accepted the message. */
  abstract send(mail: Mail): Promise<void>;
}
