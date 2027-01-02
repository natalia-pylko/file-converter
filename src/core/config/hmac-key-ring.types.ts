export interface HmacKey {
  /** Public name of the key: signed data carries it, so the right key is found after a rotation. */
  kid: string;
  secret: string;
}
