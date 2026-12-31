import { type Comment as CommentClass } from './comment.js'
import { type Post as PostClass } from './post.js'
import { type User as UserClass } from './user.js'

// Piston fills in the names that functions use once every class has loaded.
// These are undefined until then, as in an application.
export let Comment: typeof CommentClass
export let Post: typeof PostClass
export let User: typeof UserClass

export type Comment = CommentClass
export type Post = PostClass
export type User = UserClass

export function setClasses(classes: {
  Comment: typeof CommentClass
  Post: typeof PostClass
  User: typeof UserClass
}): void {
  ;({ Comment, Post, User } = classes)
}
