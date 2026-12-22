/**
 * @module
 * The comments plugin's words (ADR-0401): its English, by id, which the app's second script carries
 * and the page brings in while the plugin is on. Data only: the plugin's code imports it as a type
 * (its words part, `pluginWords`), so none of it is in the page's first script.
 */
import type { PluginWordsSlice } from "@notorious/app/plugin";

/**
 * The comments plugin's English, by id.
 */
export const COMMENTS_WORDS = {
  plugin: "comments",
  english: {
    "thr.delRep": "Delete this thread and its {count, plural, one {# reply} other {# replies}}?",
    "thr.thread": "Comment thread by {name}",
    "u.comments": "Comments",
    "thr.draft": "Comment draft",
    "thr.newComment": "New comment",
    "thr.pin":
      "Comment, {name}{agent, select, yes { (agent)} other {}}, {count, plural, one {# message} other {# messages}}{state, select, unread {, unread} resolved {, resolved} other {}}",
    "thr.placeholder": "Write a comment, @ to mention",
    "thr.post": "Post",
    "thr.resolvedBy": "Resolved by {name}",
    "thr.resolve": "Resolve",
    "thr.reopen": "Reopen",
    "u.markUnread": "Mark unread",
    "thr.delThr": "Delete thread",
    "thr.messages": "Messages",
    "u.reply": "Reply",
    "thr.delAsk": "Delete this thread?",
    "thr.editMessage": "Edit message",
    "thr.save": "Save",
    "thr.agent": "Agent",
    "thr.edited": "edited",
    "thr.syncHint": "No other device has this message yet",
    "thr.unsynced": "Not yet synced",
    "thr.edit": "Edit",
    "thr.delMsg": "Delete message",
    "thr.mentions": "People to mention",
    "thr.emoji": "Add an emoji",
    "thr.emojiPicker": "Emoji",
    "thr.mentionBot": "{name} (agent)",
    "cmt.now": "Just now",
    "cmt.minutes": "{n, number} min ago",
    "cmt.hours": "{n, number} hr ago",
    "cmt.days": "{n, plural, one {# day ago} other {# days ago}}",
    "cmt.badgeMax": "99+",
    "cmt.blockGone": "Attached block was deleted",
    "cmt.lineGone": "Attached line was deleted",
    "cmt.onCanvas": "On canvas",
    "cmt.onLine": "On a line",
    "cmt.all": "All",
    "cmt.unread": "Unread",
    "cmt.mine": "Mine",
    "cmt.mentions": "Mentions",
    "cmt.newest": "Newest",
    "cmt.oldest": "Oldest",
    "cmt.cmtUnread": "Comments, {badge} unread {count, plural, one {thread} other {threads}}",
    "cmt.markAllRead": "Mark all read",
    "cmt.search": "Search comments",
    "cmt.sort": "Sort",
    "cmt.showResolved": "Show resolved",
    "cmt.none": "No comments",
    "cmt.noneHint": "Press C, then click the board to start a thread.",
    "cmt.add": "Add a comment",
    "cmt.noMatch": "No comments match",
    "cmt.goTo":
      "Go to the comment by {name}{state, select, unread {, unread} resolved {, resolved} other {}}",
    "cmt.placeRep": "{place} · {count, plural, one {# reply} other {# replies}}",
    "cmt.markRead": "Mark read",
    "cmt.step":
      "{wrap, select, start {Reached the end, back at the first comment. } end {Reached the start, on the last comment. } other {}}Comment {index, number} of {count, number} by {name}",
    "cmt.linkTitle": "Comment on this board",
    "cmt.menu": "Thread actions",
    "cmt.openThread": "Open thread",
    "cmt.closeThread": "Close thread",
    "cmt.copyLink": "Copy link to thread",
    "cmt.thinned":
      "Pins close together are shown as one at this zoom. Zoom in to see each, or open Comments for all.",
    "cmt.more": "and {count, plural, one {# more comment} other {# more comments}} here",
    "cmt.stepNone": "{unread, select, yes {No unread comments} other {No comments}}",
  },
} as const satisfies PluginWordsSlice;
