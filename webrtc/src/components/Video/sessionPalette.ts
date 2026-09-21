/**
 * The room's document colours.
 *
 * Their own module because the editor mount helper needs them and `SessionDocuments` imports
 * that helper — keeping them there would be a cycle. `SessionDocuments` re-exports both, so
 * existing importers are unaffected.
 */
export const PARCHMENT = "#F7EDE4";
export const PARCHMENT_INK = "#102D37";
