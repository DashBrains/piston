export class Greeting {
  // The parameter hides the autoloaded User.
  for(User: { id: string }): string {
    return `Hello ${User.id}, meet ${ApplicationModel.kinds().join(' and ')}`
  }
}
