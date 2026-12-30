import { InvalidMember } from "./members";

export class InvalidSpaceName extends InvalidMember {}

const SPACE_NAME_LENGTH = 40;

// RULARK-059: the name goes in the invite email, so it can hold neither a link nor a phone number.
export function validSpaceName(value: string): string {
  const name = value.normalize("NFC").trim();
  if (!name) throw new InvalidSpaceName("The name of the space must not be blank.");
  if ([...name].length > SPACE_NAME_LENGTH) throw new InvalidSpaceName(`A name has at most ${SPACE_NAME_LENGTH} characters.`);
  // \p{M}: the marks that some alphabets write their letters with.
  // A mark alone or an invisible letter, such as U+3164, would show a blank name.
  if (!/^[\p{L}\p{M}\p{Nd} \-'’&]+$/u.test(name) || !/[\p{L}\p{Nd}]/u.test(name) || /\p{Default_Ignorable_Code_Point}/u.test(name)) throw new InvalidSpaceName("A name can have only letters, digits, spaces, hyphens, apostrophes and ampersands.");
  if ((name.match(/\p{Nd}/gu)?.length ?? 0) > 4) throw new InvalidSpaceName("A name can have at most 4 digits.");
  return name;
}
