import { column, newBlock, newDesign, type Block, type Design } from '../../shared/blocks.ts'

/** The ready-made templates a new installation starts with. Administrators can edit, hide or delete any of them. */
export interface ReadyMade {
  name: string
  category: string
  subject: string
  design: Design
}

const h = (html: string, values: Partial<Extract<Block, { type: 'heading' }>> = {}) => newBlock('heading', { html, ...values })
const p = (html: string, values: Partial<Extract<Block, { type: 'text' }>> = {}) => newBlock('text', { html, ...values })
const btn = (label: string, url: string, values: Partial<Extract<Block, { type: 'button' }>> = {}) => newBlock('button', { label, url, ...values })
const gap = (height: number, background = '') => newBlock('spacer', { height, background })
const rule = (line: string, values: Partial<Extract<Block, { type: 'divider' }>> = {}) => newBlock('divider', { line, ...values })
const html = (source: string, values: Partial<Extract<Block, { type: 'html' }>> = {}) => newBlock('html', { html: source, ...values })
const row = (title: string, value: string, detail = '', strong = false) => ({ title, detail, value, strong })

/** A strip of colored cells. Drawn with a table, so it shows even where pictures are blocked. */
const strip = (colors: string[], height: number) =>
  html(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%"><tr>${colors.map((c) => `<td bgcolor="${c}" height="${height}" style="height:${height}px;background:${c};font-size:0;line-height:0">&nbsp;</td>`).join('')}</tr></table>`)

const footer = (color: string, background = '') =>
  p('You are receiving this because you signed up at {{company}}.<br><a href="{{unsubscribe_link}}" style="color:inherit">Unsubscribe</a>', { size: 12, color, background, padTop: 20, padBottom: 28 })

export const library = (): ReadyMade[] => [
  {
    name: 'Welcome',
    category: 'Marketing',
    subject: 'Welcome to {{company}}',
    design: newDesign({
      page: '#0f3d33', body: '#ffffff', text: '#123129', link: '#0f7a5f', font: 'humanist', radius: 18, preheader: 'Three small things to do first.',
      blocks: [
        h('{{company}}', { size: 18, background: '#15b79a', color: '#06251d', padTop: 28, padBottom: 0 }),
        h('Good to have you, {{first_name}}', { size: 46, background: '#15b79a', color: '#06251d', padTop: 56, padBottom: 40 }),
        p('Your account is ready. Most people are up and running in about five minutes, and these three steps are the ones that matter.', { size: 17, padTop: 32, padBottom: 12 }),
        newBlock('list', {
          size: 16,
          rows: [row('1. Finish your profile', '1 min', 'So the right people can find you.'), row('2. Invite someone you work with', '1 min', 'Everything is easier with company.'), row('3. Try your first project', '3 min', 'Use the sample one, nothing can break.')],
        }),
        btn('Open my account', '{{account_link}}', { fill: '#0f3d33', padTop: 20, padBottom: 24, radius: 10 }),
        p('Stuck on something? Reply to this email and a person will answer.', { padBottom: 36 }),
      ],
    }),
  },
  {
    name: 'Product launch',
    category: 'Marketing',
    subject: 'It’s here: {{product_name}}',
    design: newDesign({
      page: '#000000', body: '#0c0c0e', text: '#f3f1ec', link: '#ffb224', font: 'sans', radius: 0, margin: 0, preheader: 'Available from today.',
      blocks: [
        p('{{company}}', { size: 15, padTop: 32, padBottom: 72 }),
        h('{{product_name}} is out today', { size: 64, weight: 800, padBottom: 24 }),
        p('We spent two years on one question: what if it just worked the first time? Here is the answer.', { size: 19, padBottom: 24 }),
        btn('See it in action', '{{product_link}}', { fill: '#ffb224', ink: '#191204', radius: 0, padBottom: 64 }),
        strip(['#ff5d4d', '#ffb224', '#15b79a', '#7c5cff'], 10),
        newBlock('columns', { padTop: 44, padBottom: 44, gap: 32, columns: [{ ...column(), heading: 'Twice as fast', html: 'Start to finish in half the time of the last version.' }, { ...column(), heading: 'Half the weight', html: 'Light enough to forget you are carrying it.' }, { ...column(), heading: 'Five years', html: 'That is how long the guarantee runs.' }] }),
        p('From {{price}}. Ships on {{ship_date}}.', { size: 16, color: '#b5b2ab', padBottom: 48 }),
      ],
    }),
  },
  {
    name: 'Sale',
    category: 'Marketing',
    subject: '{{discount}} off until {{end_date}}',
    design: newDesign({
      page: '#ffd9d2', body: '#ff5d4d', text: '#2a0a05', link: '#2a0a05', font: 'sans', radius: 0, margin: 0, preheader: 'Everything. No small print to trip over.',
      blocks: [
        p('<b>{{company}}</b>', { size: 16, padTop: 32, padBottom: 40 }),
        h('{{discount}} off', { size: 104, weight: 800, padBottom: 8 }),
        h('everything in the shop', { size: 40, weight: 800, padBottom: 28 }),
        p('Use the code <b>{{code}}</b> when you pay. It works on every order until {{end_date}}, including things that are already reduced.', { size: 18, padBottom: 28 }),
        btn('Go to the shop', '{{shop_link}}', { fill: '#2a0a05', ink: '#ffffff', radius: 60, full: true, padBottom: 44 }),
        footer('#5c1b10', '#ff7a6c'),
      ],
    }),
  },
  {
    name: 'Order confirmation',
    category: 'Orders',
    subject: 'We’ve got your order {{order_number}}',
    design: newDesign({
      page: '#e9edf0', body: '#ffffff', text: '#1b2830', link: '#14698f', font: 'system', radius: 14, preheader: 'Thank you. Here is what happens next.',
      blocks: [
        p('<b>{{company}}</b>', { size: 16, padTop: 32, padBottom: 28 }),
        h('Thank you, {{first_name}}', { size: 32 }),
        p('We are packing order <b>{{order_number}}</b> now. You will get another message with a tracking link as soon as it leaves.', { padBottom: 20 }),
        newBlock('list', { rows: [row('{{item_1}}', '{{price_1}}', 'Quantity 1'), row('{{item_2}}', '{{price_2}}', 'Quantity 1'), row('Delivery', '{{delivery_price}}'), row('Total', '{{total}}', '', true)], padBottom: 28 }),
        newBlock('columns', { cell: '#f3f6f8', radius: 10, padBottom: 28, gap: 16, columns: [{ ...column(), heading: 'Going to', html: '{{delivery_address}}' }, { ...column(), heading: 'Paid with', html: '{{payment_method}}' }] }),
        btn('View my order', '{{order_link}}', { fill: '#1b2830', padBottom: 36 }),
      ],
    }),
  },
  {
    name: 'Shipping update',
    category: 'Orders',
    subject: 'Your order is on its way',
    design: newDesign({
      page: '#fff3d6', body: '#ffffff', text: '#33270b', link: '#8a5a00', font: 'humanist', radius: 20, preheader: 'It should reach you on {{delivery_date}}.',
      blocks: [
        h('On its way', { size: 54, weight: 800, background: '#ffb224', padTop: 44, padBottom: 8 }),
        p('Order {{order_number}} left our warehouse this morning.', { size: 18, background: '#ffb224', padTop: 0, padBottom: 36 }),
        html(
          `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%"><tr>${['Ordered', 'Packed', 'On its way', 'Delivered'].map((label, i) => `<td width="25%" style="width:25%;padding:0 3px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td height="8" bgcolor="${i < 3 ? '#33270b' : '#ecdfc0'}" style="height:8px;background:${i < 3 ? '#33270b' : '#ecdfc0'};border-radius:4px;font-size:0;line-height:0">&nbsp;</td></tr><tr><td style="padding-top:8px;font-family:'Trebuchet MS',Tahoma,sans-serif;font-size:13px;color:${i < 3 ? '#33270b' : '#8d8060'}">${label}</td></tr></table></td>`).join('')}</tr></table>`,
          { padSide: 37, padTop: 36, padBottom: 16 },
        ),
        newBlock('list', { rows: [row('Expected', '{{delivery_date}}'), row('Carrier', '{{carrier}}'), row('Tracking number', '{{tracking_number}}')] }),
        btn('Track my parcel', '{{tracking_link}}', { fill: '#33270b', radius: 60, padTop: 20, padBottom: 40 }),
      ],
    }),
  },
  {
    name: 'Invoice',
    category: 'Orders',
    subject: 'Invoice {{invoice_number}} from {{company}}',
    design: newDesign({
      page: '#ffffff', body: '#ffffff', text: '#1a1a1a', link: '#1a1a1a', font: 'sans', radius: 0, width: 640, preheader: 'Due on {{due_date}}.',
      blocks: [
        strip(['#7c5cff'], 8),
        h('Invoice', { size: 44, weight: 800, padTop: 36, padBottom: 28, padSide: 0 }),
        newBlock('columns', { padSide: 0, padBottom: 28, columns: [{ ...column(), heading: 'From', html: '{{company}}<br>{{company_address}}' }, { ...column(), heading: 'To', html: '{{client_name}}<br>{{client_address}}' }, { ...column(), heading: 'Details', html: 'Number {{invoice_number}}<br>Issued {{invoice_date}}<br>Due {{due_date}}' }] }),
        newBlock('list', { padSide: 0, rows: [row('{{service_1}}', '{{amount_1}}', '{{service_1_detail}}'), row('{{service_2}}', '{{amount_2}}', '{{service_2_detail}}'), row('Tax', '{{tax}}'), row('Amount due', '{{total}}', '', true)], padBottom: 28 }),
        p('Please pay by bank transfer to <b>{{bank_account}}</b> and use the invoice number as the reference.', { padSide: 0, padBottom: 12 }),
        p('Thank you for your business.', { padSide: 0, padBottom: 40 }),
      ],
    }),
  },
  {
    name: 'Payment reminder',
    category: 'Business',
    subject: 'A reminder about invoice {{invoice_number}}',
    design: newDesign({
      page: '#eceaf4', body: '#ffffff', text: '#241f38', link: '#4a35b0', font: 'system', radius: 12,
      blocks: [
        p('Hi {{first_name}},', { padTop: 40 }),
        p('Invoice {{invoice_number}} was due on {{due_date}} and we have not seen the payment yet. If it is already on its way, thank you, and please ignore this message.'),
        h('{{total}}', { size: 48, weight: 800, background: '#f1edff', color: '#3a2a94', padTop: 28, padBottom: 4 }),
        p('Due {{due_date}}', { background: '#f1edff', color: '#3a2a94', padTop: 0, padBottom: 28 }),
        btn('Pay the invoice', '{{payment_link}}', { fill: '#3a2a94', padTop: 28 }),
        p('If something about the invoice is not right, reply here and we will sort it out.<br><br>{{my_name}}<br>{{company}}', { padBottom: 40 }),
      ],
    }),
  },
  {
    name: 'Meeting follow-up',
    category: 'Business',
    subject: 'Notes from our meeting on {{meeting_date}}',
    design: newDesign({
      page: '#ffffff', body: '#ffffff', text: '#202124', link: '#1a5fd0', font: 'sans', radius: 0, margin: 8, width: 620,
      blocks: [
        p('Hi {{first_name}},', { padSide: 0 }),
        p('Thank you for your time on {{meeting_date}}. Here is what we agreed, so we both have it in writing.', { padSide: 0 }),
        h('Decisions', { size: 19, padSide: 0, padTop: 18, padBottom: 4 }),
        p('<ul style="margin:0;padding-left:20px"><li>{{decision_1}}</li><li>{{decision_2}}</li></ul>', { padSide: 0 }),
        h('Who does what', { size: 19, padSide: 0, padTop: 18, padBottom: 4 }),
        newBlock('list', { padSide: 0, rows: [row('{{task_1}}', '{{date_1}}', '{{person_1}}'), row('{{task_2}}', '{{date_2}}', '{{person_2}}')] }),
        p('Did I miss anything? If not, I will check in again on {{next_date}}.', { padSide: 0 }),
        p('Best,<br>{{my_name}}', { padSide: 0, padBottom: 24 }),
      ],
    }),
  },
  {
    name: 'Proposal',
    category: 'Business',
    subject: 'A proposal for {{client_company}}',
    design: newDesign({
      page: '#dfe7e2', body: '#ffffff', text: '#17211c', link: '#1f6b4a', font: 'serif', radius: 4, preheader: 'What we would do, when, and what it costs.',
      blocks: [
        p('Prepared for {{client_company}} by {{company}}', { size: 15, padTop: 44, padBottom: 20 }),
        h('{{project_name}}', { size: 46, weight: 400, padBottom: 20 }),
        p('{{first_name}}, thank you for telling us about your plans. This is how we would approach them.', { size: 18, padBottom: 16 }),
        newBlock('list', { size: 16, rows: [row('Discover', 'Week 1', 'Talk to the people who will use it.'), row('Design', 'Weeks 2 to 4', 'Two directions, one decision.'), row('Build and launch', 'Weeks 5 to 8', 'In small steps you can see.')] }),
        h('{{price}}', { size: 40, weight: 400, background: '#1f3d2f', color: '#ffffff', padTop: 32, padBottom: 6 }),
        p('Fixed price, all included. Valid until {{valid_until}}.', { background: '#1f3d2f', color: '#d5e4db', padTop: 0, padBottom: 32 }),
        btn('Read the full proposal', '{{proposal_link}}', { fill: '#1f3d2f', radius: 2, padTop: 28, padBottom: 40 }),
      ],
    }),
  },
  {
    name: 'Feedback request',
    category: 'Business',
    subject: 'How did we do?',
    design: newDesign({
      page: '#f4f4f2', body: '#ffffff', text: '#1f1f1d', link: '#1f1f1d', font: 'system', radius: 22, preheader: 'One question, one tap.',
      blocks: [
        h('How was it, {{first_name}}?', { size: 34, align: 'center', padTop: 48 }),
        p('Tap a number. That is the whole survey.', { size: 17, align: 'center', padBottom: 20 }),
        html(
          `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0"><tr>${[['1', '#ff5d4d'], ['2', '#ff8a4d'], ['3', '#ffb224'], ['4', '#9cc446'], ['5', '#15b79a']].map(([n, c]) => `<td style="padding:0 5px"><a href="{{survey_link}}?score=${n}" target="_blank" style="display:block;width:56px;height:56px;border-radius:28px;background:${c};color:#121211;font-family:Arial,sans-serif;font-size:22px;font-weight:700;line-height:56px;text-align:center;text-decoration:none">${n}</a></td>`).join('')}</tr></table>`,
          { padBottom: 12 },
        ),
        p('1 means never again, 5 means tell my friends.', { size: 14, align: 'center', color: '#6d6d68', padBottom: 48 }),
      ],
    }),
  },
  {
    name: 'Event invitation',
    category: 'Events',
    subject: 'You’re invited: {{event_name}}',
    design: newDesign({
      page: '#2a1f5c', body: '#7c5cff', text: '#ffffff', link: '#ffffff', font: 'book', radius: 24, preheader: '{{event_date}} at {{event_place}}',
      blocks: [
        p('{{host_name}} invites you to', { size: 18, align: 'center', padTop: 64, padBottom: 12 }),
        h('{{event_name}}', { size: 58, weight: 400, align: 'center', padBottom: 32 }),
        newBlock('list', { padSide: 64, size: 17, rows: [row('When', '{{event_date}}'), row('Time', '{{event_time}}'), row('Where', '{{event_place}}'), row('Wear', '{{dress_code}}')], padBottom: 32 }),
        btn('I’ll be there', '{{rsvp_link}}', { align: 'center', fill: '#ffffff', ink: '#2a1f5c', radius: 60, padBottom: 20 }),
        p('Please answer by {{rsvp_date}}.', { size: 15, align: 'center', padBottom: 64 }),
      ],
    }),
  },
  {
    name: 'Event schedule',
    category: 'Events',
    subject: 'Your day at {{event_name}}',
    design: newDesign({
      page: '#d9e6ff', body: '#ffffff', text: '#0d1f3f', link: '#1747b0', font: 'sans', radius: 0, preheader: 'Doors open at {{doors_open}}.',
      blocks: [
        strip(['#0d1f3f', '#0d1f3f', '#ff5d4d', '#0d1f3f'], 14),
        h('{{event_name}}', { size: 40, weight: 800, padTop: 36, padBottom: 4 }),
        p('{{event_date}}, {{event_place}}', { size: 17, padTop: 0, padBottom: 20 }),
        newBlock('list', { size: 16, rows: [row('Doors and coffee', '{{doors_open}}'), row('{{talk_1}}', '{{time_1}}', '{{speaker_1}}'), row('{{talk_2}}', '{{time_2}}', '{{speaker_2}}'), row('Lunch', '{{lunch_time}}'), row('{{talk_3}}', '{{time_3}}', '{{speaker_3}}')] }),
        newBlock('columns', { cell: '#eef4ff', padTop: 20, padBottom: 32, gap: 16, columns: [{ ...column(), heading: 'Getting there', html: '{{directions}}' }, { ...column(), heading: 'Bring', html: 'This email and a photo ID.' }] }),
      ],
    }),
  },
  {
    name: 'Newsletter',
    category: 'Newsletters',
    subject: '{{newsletter_name}}: {{lead_headline}}',
    design: newDesign({
      page: '#ffffff', body: '#ffffff', text: '#161616', link: '#c2361f', font: 'serif', radius: 0, width: 640, margin: 0, preheader: '{{lead_summary}}',
      blocks: [
        h('{{newsletter_name}}', { size: 52, weight: 700, align: 'center', padTop: 40, padBottom: 6, padSide: 24 }),
        p('{{issue_date}}', { size: 15, align: 'center', padTop: 0, padBottom: 20, padSide: 24 }),
        strip(['#161616'], 4),
        h('{{lead_headline}}', { size: 36, weight: 400, padTop: 36, padSide: 24 }),
        p('{{lead_summary}}', { size: 18, padSide: 24 }),
        btn('Read the story', '{{lead_link}}', { style: 'outline', fill: '#161616', radius: 0, padSide: 24, padBottom: 36 }),
        rule('#161616', { padSide: 24 }),
        newBlock('columns', { padSide: 24, padTop: 24, padBottom: 32, gap: 32, columns: [{ ...column(), heading: '{{story_2}}', html: '{{story_2_summary}}', label: 'Read more', url: '{{story_2_link}}' }, { ...column(), heading: '{{story_3}}', html: '{{story_3_summary}}', label: 'Read more', url: '{{story_3_link}}' }] }),
        newBlock('social', { padSide: 24, background: '#161616', color: '#ffffff', padTop: 24, padBottom: 8 }),
        p('{{newsletter_name}}, {{company_address}}<br><a href="{{unsubscribe_link}}" style="color:#b9b9b9">Unsubscribe</a>', { size: 13, padSide: 24, background: '#161616', color: '#b9b9b9', padTop: 0, padBottom: 28 }),
      ],
    }),
  },
  {
    name: 'Weekly update',
    category: 'Newsletters',
    subject: 'Week {{week_number}} at {{team_name}}',
    design: newDesign({
      page: '#dcefea', body: '#ffffff', text: '#10332b', link: '#0f7a5f', font: 'humanist', radius: 16, preheader: 'Done, next, and where we need help.',
      blocks: [
        h('Week {{week_number}}', { size: 50, weight: 800, background: '#10332b', color: '#7fe3cf', padTop: 36, padBottom: 32 }),
        h('Done', { size: 22, padTop: 30, padBottom: 2 }),
        p('<ul style="margin:0;padding-left:20px"><li>{{done_1}}</li><li>{{done_2}}</li><li>{{done_3}}</li></ul>'),
        h('Next', { size: 22, padTop: 16, padBottom: 2 }),
        p('<ul style="margin:0;padding-left:20px"><li>{{next_1}}</li><li>{{next_2}}</li></ul>'),
        h('We need help with', { size: 22, padTop: 16, padBottom: 2 }),
        p('{{help_needed}}', { padBottom: 20 }),
        p('Questions? Reply to {{my_name}}.', { size: 14, background: '#eef8f5', padTop: 18, padBottom: 18 }),
      ],
    }),
  },
  {
    name: 'Thank-you note',
    category: 'Personal',
    subject: 'Thank you, {{first_name}}',
    design: newDesign({
      page: '#f7d9e6', body: '#fffafc', text: '#4a1730', link: '#a02c63', font: 'book', radius: 6, width: 520, margin: 48,
      blocks: [
        gap(40),
        h('Thank you', { size: 56, weight: 400, align: 'center', color: '#a02c63' }),
        p('Dear {{first_name}},<br><br>{{what_for}} meant a great deal to me. I wanted to say so properly, and not just in passing.<br><br>It made a real difference, and I will not forget it.', { size: 18, padTop: 16, padBottom: 24, padSide: 56 }),
        p('With love,<br>{{my_name}}', { size: 18, padSide: 56, padBottom: 56 }),
      ],
    }),
  },
  {
    name: 'Birthday party',
    category: 'Personal',
    subject: '{{birthday_name}} is turning {{age}}!',
    design: newDesign({
      page: '#ffb224', body: '#ffffff', text: '#2b1b00', link: '#2b1b00', font: 'humanist', radius: 28, preheader: 'Cake is guaranteed.',
      blocks: [
        strip(['#ff5d4d', '#7c5cff', '#15b79a', '#ffb224', '#ff7ab8', '#ff5d4d', '#7c5cff', '#15b79a', '#ffb224', '#ff7ab8'], 26),
        h('{{age}}', { size: 120, weight: 800, align: 'center', color: '#ff5d4d', padTop: 32, padBottom: 0 }),
        h('{{birthday_name}} is having a party', { size: 32, weight: 800, align: 'center', padTop: 4, padBottom: 16 }),
        p('{{party_date}} at {{party_time}}<br>{{party_place}}', { size: 19, align: 'center', padBottom: 20 }),
        btn('Count me in', 'mailto:{{my_email}}?subject=I%27m%20coming', { align: 'center', fill: '#7c5cff', radius: 60, padBottom: 16 }),
        p('Bring a swimsuit, an appetite, or both.', { size: 15, align: 'center', padBottom: 36 }),
        strip(['#ff7ab8', '#ffb224', '#15b79a', '#7c5cff', '#ff5d4d', '#ff7ab8', '#ffb224', '#15b79a', '#7c5cff', '#ff5d4d'], 26),
      ],
    }),
  },
]
