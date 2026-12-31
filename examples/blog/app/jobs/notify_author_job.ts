import * as z from 'zod'

export class NotifyAuthorJob extends ApplicationJob.args({
  commentId: z.int(),
}) {
  async perform() {
    const comment = await Comment.find(this.args.commentId)
    const post = await Post.find(comment.postId)

    // eslint-disable-next-line no-console -- Mail is not built yet.
    console.info(
      `New comment #${comment.id} on "${post.title}" (post #${post.id}).`,
    )
  }
}
