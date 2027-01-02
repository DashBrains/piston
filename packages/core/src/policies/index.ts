/** The user that a policy's rules answer for. */
export class Policy<User> {
  constructor(readonly user: User) {}
}
