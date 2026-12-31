import { expect, test, vi } from 'vitest'

test('NotifyAuthorJob logs a notice for the comment', async () => {
  const post = await PostFactory.create({ title: 'First post' })
  const comment = await CommentFactory.create({ postId: post.id })
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})

  try {
    await NotifyAuthorJob.later({ commentId: comment.id })
    assertEnqueued(NotifyAuthorJob, { commentId: comment.id })

    await runJobs()

    expect(info).toHaveBeenCalledWith(
      `New comment #${comment.id} on "First post" (post #${post.id}).`,
    )
  } finally {
    info.mockRestore()
  }
})

test('NotifyAuthorJob drops when the comment was deleted', async () => {
  const comment = await CommentFactory.create()
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})

  try {
    await NotifyAuthorJob.later({ commentId: comment.id })
    await comment.destroy()

    await runJobs()

    expect(info).not.toHaveBeenCalled()

    expect(error).toHaveBeenCalledWith(
      'Job NotifyAuthorJob, attempt 1: dropped.',
      expect.any(RecordNotFound),
    )
  } finally {
    info.mockRestore()
    error.mockRestore()
  }
})
