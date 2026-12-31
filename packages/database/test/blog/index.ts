import { Comment } from './comment.js'
import { setClasses } from './loaded-classes.js'
import { Post } from './post.js'
import { User } from './user.js'

setClasses({ Comment, Post, User })

export { Comment, Post, User }
