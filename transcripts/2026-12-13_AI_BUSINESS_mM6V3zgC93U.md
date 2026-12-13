# How This AI agent Saved $17000 For A Fashion Store!

Source: https://www.youtube.com/watch?v=mM6V3zgC93U
Transcript method: verified GitHub transcript cache

## Transcript

[0:00] Hey everyone, it's Andrea from King of
[0:02] Automation where we build systems that
[0:04] set you free. I just finished deploying
[0:06] a customer support agent for a high-end
[0:08] fashion boutique in LA. This thing
[0:10] handles over 500 conversations a month,
[0:12] connects directly to their Shopify for
[0:14] real-time order tracking and product
[0:16] recommendations, and it's saving them
[0:18] about $17,000 a year while giving them
[0:20] 247 coverage. The best part, it
[0:23] escalates only when it needs to, which
[0:25] means their team focuses on the
[0:27] conversations that actually need a human
[0:28] touch. Now, come take a look at it with
[0:30] me. Our backend is in N8N self-hosted,
[0:33] which means zero recurring costs. As you
[0:35] can see, it's triggered from a web hook
[0:37] connected to their website through UAT.
[0:39] Pretty straightforward setup. The brain
[0:41] of the system is this AI agent. It's
[0:43] running GPT40 Mini through Open Router,
[0:46] which gives us two major advantages.
[0:48] First, 40 Mini is about 60% cheaper than
[0:51] GPT4, but still maintains around 90% of
[0:54] the accuracy for well-defined tasks like
[0:56] this. We're talking about less than $20
[0:58] a month in API costs for 500
[1:00] conversations. Second, Open Router is an
[1:03] aggregator, so we can switch between
[1:05] different AI providers, OpenAI,
[1:07] Anthropic, Gemini, whenever we need to.
[1:10] That means if there's downtime or if a
[1:12] better model drops, we just flip a
[1:13] switch. And speaking of reliability,
[1:15] there's a fallback model here. If the
[1:17] primary one goes down, the system
[1:19] automatically switches. No dropped
[1:21] conversations. Now, this is where it
[1:23] gets interesting. The past chat's memory
[1:25] stores the last 1,000 interactions.
[1:28] That's what makes this feel human
[1:29] instead of robotic. It remembers context
[1:32] across the entire conversation, so
[1:33] customers aren't repeating themselves or
[1:35] getting those generic FAQ responses that
[1:38] nobody likes. The agent is connected to
[1:40] Shopify through two API endpoints. The
[1:43] first one, get product, handles
[1:45] recommendations. Someone asks for
[1:46] trousers under $400 from a specific
[1:49] brand. The agent queries Shopify and
[1:51] gives intelligent suggestions based on
[1:53] what's actually in stock. The second
[1:54] one, order details, solves the where's
[1:56] my order problem. That's usually 40 to
[1:59] 50% of support volume for e-commerce.
[2:01] Instead of a human checking Shopify
[2:03] manually, the agent pulls tracking info
[2:05] and delivery status in real time. About
[2:07] 90% of these queries get resolved
[2:09] without any human involvement. This
[2:11] normalizer node is just cleaning up the
[2:12] output, making sure responses go back in
[2:14] plain text like a human would write.
[2:16] Nothing fancy, but it matters for the
[2:18] user experience. Here's the smart
[2:20] routing. If the conversation gets
[2:21] complex, maybe someone wants to schedule
[2:23] a showroom appointment or there's an
[2:25] issue the AI can't handle, it creates a
[2:27] Zenesk ticket and alerts the team. The
[2:29] keyword is selective. We're only
[2:31] escalating what actually needs human
[2:33] judgment. They also have an identical
[2:35] system running for email support. Same
[2:37] AI logic, same Shopify integration, same
[2:40] memory. The only difference is the
[2:42] trigger comes from their Microsoft
[2:43] Outlook inbox instead of a web hook. And
[2:46] the output sends an email reply instead
[2:48] of a chat message. It even maintains
[2:50] conversation threads so customers get
[2:51] context in every response. And if
[2:53] anything breaks, there's an error
[2:55] handler that notifies our team
[2:56] immediately so we can jump in and fix
[2:58] it. When you're relying on third party
[3:00] APIs and AI models that update
[3:02] constantly, you need monitoring built in
[3:04] from day one. So why does this approach
[3:06] work so well? Three reasons. One, it's
[3:09] always on. Weekends, holidays, 3:00 a.m.
[3:12] Doesn't matter. The agent responds
[3:14] instantly. Manual support would need
[3:16] premium pay for after hours coverage.
[3:18] This costs the same whether it's Tuesday
[3:20] morning or Saturday night. Two, it
[3:22] scales without adding headcount. 500
[3:25] conversations this month, 2,000 next
[3:27] month. The system handles it. Manual
[3:30] support would mean hiring another person
[3:31] or burning out your current team. Three,
[3:34] it stays current. Their policies change.
[3:36] They add new products, update, return
[3:38] windows, whatever. You just edit the
[3:40] prompt in plain text and the agent
[3:42] adapts. No retraining, no complicated
[3:45] workflow changes. The result, they went
[3:47] from spending about 67 hours a month on
[3:49] routine support questions to about seven
[3:51] hours handling only the complex stuff.
[3:53] That's a 10 times multiplier on their
[3:55] team's capacity. And the cost went from
[3:57] $1,500 a month to around $100. Let me
[4:00] show you the math. Here's what the
[4:02] human-based approach looks like. 500
[4:04] conversations a month, 8 minutes each to
[4:06] handle manually. That's 67 hours of
[4:08] work. At $22.50 50 cents an hour for
[4:10] part-time support in LA, you're looking
[4:12] at $1,500 a month or $18,000 a year. The
[4:16] automated approach, N8N is free because
[4:18] it's self-hosted. Uhat is $15 a month,
[4:21] about $20 in API costs, plus the 7 hours
[4:25] of human time for escalations. Total
[4:27] comes out to roughly $100 a month.
[4:29] That's $1,400 in monthly savings or
[4:31] about $17,000 a year. And that's
[4:33] conservative. It doesn't account for the
[4:35] premium you'd pay for weekend or after
[4:37] hours coverage, which would push the
[4:39] manual cost even higher. But the bigger
[4:41] value isn't just cost, it's capacity.
[4:44] Their team isn't drowning in where's my
[4:45] order questions anymore. They're
[4:47] focusing on the high-v value
[4:48] conversations, the ones where a human
[4:50] actually adds something. That frees them
[4:52] up to think about growth instead of just
[4:54] keeping up with support volume. Now,
[4:55] here's where this gets really
[4:56] interesting. What I just showed you is
[4:58] the foundation, but this system can do
[5:00] way more. Right now, the agent handles
[5:02] support reactively, but we can add
[5:04] upsell intelligence. Customers looking
[5:06] at trousers. The agent suggests matching
[5:09] pieces from inventory based on what's
[5:11] actually in stock and their budget. Even
[5:13] a 5% conversion rate on that adds $1,000
[5:15] to $2,000 a month in revenue. That's 10
[5:18] to 20 times the cost of running the
[5:20] whole system. Then there's multi-
[5:21] channelannel expansion. Instagram DMs,
[5:23] WhatsApp, SMS, fashion brands get 200 to
[5:26] 300 DMs a month on Instagram alone. Most
[5:29] of them are support questions. Same
[5:30] logic, different front end. You already
[5:33] supports all these channels, so you're
[5:34] talking about an hour of setup per
[5:36] channel to absorb another 30 to 40 hours
[5:38] of manual work. And if you want
[5:40] visibility, we can build an analytics
[5:42] layer. Track which products generate the
[5:43] most questions, which conversations
[5:45] escalate, and why, response times by
[5:48] channel, all feeding into a dashboard so
[5:50] you can see exactly where the friction
[5:52] is in your customer experience. The core
[5:54] system handles today's volume. These
[5:56] upgrades prepare you for 10 times growth
[5:58] without 10 times costs. So, if you're
[6:00] running an online business and your team
[6:02] is overwhelmed by support requests
[6:03] during peak times, you're likely missing
[6:06] revenue opportunities because no one's
[6:07] online on weekends or customers are
[6:09] bouncing because response times are too
[6:11] slow. This is the solution that will
[6:13] turn the tables for you. Shoot me a DM
[6:15] or drop a comment. I'll walk you through
[6:17] how we'd build this for your specific
[6:18] situation. Thanks for watching. I'll see
[6:20] you in the next one.
