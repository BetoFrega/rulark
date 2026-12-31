// The request reaches no space, for the reason the message gives.
export class NoSpace extends Error {
  constructor(message = "You are not in any space of this Rulark, so there is no product or Rule to show or change.") {
    super(message);
  }
}

export class SpaceBlocked extends NoSpace {
  constructor(name: string) {
    super(`The operator of this Rulark blocked the space ${name}, so nobody can see or change anything in it. Nothing was deleted.`);
  }
}
