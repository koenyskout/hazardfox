import { projectBuilder } from './build'
import { addSignal, predicateOf } from './formal'
import { defineEnumType, defineRangeType, defineSymbolicType, updateItem } from './ops'
import { mention } from './refs'
import type { Id, Project } from './types'
import { relEnds, typeSpec } from './create'
import { and, count, eq, every, ne, not, ge, gt, is, isNot, ite, implies, num, oneOf, or, param, primed, none, some, val, variable, inWords, type Expr } from './lang'

/**
 * Web shop, after the lecture slides "STPA-Sec worked example: e-shop" (Resilience and Security by Design, KU Leuven). Losses, hazards, control
 * structure and UCAs follow the slides; the domain model, conditions, operations, signals and beliefs are ours (the slides have none), and so are
 * the refund / return / order-history additions the slides ask for (they note that the control structure has no refund or return actions and no
 * control action that can disclose customer details). Loss L5 / hazard H7 (financial reporting) is left out: the slides call it out of scope.
 */
export function eshopExampleProject(): Project {
  const b = projectBuilder({
    name: 'E-shop (STPA-Sec lecture example)',
    description: 'Web shop that sells products over the internet by accepting orders, handling payment, shipping goods and accepting returns. Follows the slides "STPA-Sec worked example: e-shop" (RSbD 2026-2027); the domain model (orders placed by customers, shipments that fulfil orders and contain products, charges, a symbolic Address type), conditions and operations are added here. Differences from the slides: the control structure also has refund, return and order-history actions (the slides note they are missing); L5/H7 (financial reporting) is out of scope; UCA 2.3 is linked to H3.1 (the slide says H2.2) and UCA 2.5 to H2.3 and H3.1.',
  })
  const { add: A } = b

  /* ---- losses, hazards, constraints */
  const L1 = A('loss', { title: 'Loss of reputation / customer satisfaction', description: 'Customers are not satisfied with the shop or lose their trust in it.' })
  const L2 = A('loss', { title: 'Loss of assets (goods, money)', description: 'Giving products or money away.' })
  const L3 = A('loss', { title: "Loss of customer's personal information", description: 'GDPR violation.' })
  const L4 = A('loss', { title: 'Loss of function', description: 'Not able to sell products.' })

  const H1 = A('hazard', { title: 'A paid order is not delivered correctly to the customer', lossLinks: [L1] })
  const H11 = A('hazard', { title: 'Nothing is shipped', parent: H1 })
  const H12 = A('hazard', { title: 'Wrong item is shipped', parent: H1 })
  const H13 = A('hazard', { title: 'Item is shipped to someone else', parent: H1 })
  const H2 = A('hazard', { title: 'The system ships an item that was not paid for', lossLinks: [L2] })
  const H21 = A('hazard', { title: 'Item was not ordered by anybody', parent: H2 })
  const H22 = A('hazard', { title: 'Item from a single (paid) order is shipped multiple times', parent: H2 })
  const H23 = A('hazard', { title: 'Item is ordered but not paid (or not paid entire amount due)', parent: H2 })
  const H3 = A('hazard', { title: 'The system charges too much money to a customer', lossLinks: [L1] })
  const H31 = A('hazard', { title: 'Customer paid too much for an order (including paid multiple times)', parent: H3 })
  const H32 = A('hazard', { title: "Customer paid someone else's order", parent: H3 })
  const H4 = A('hazard', { title: 'The system makes it impossible for a customer to place an order', lossLinks: [L1, L4] })
  const H5 = A('hazard', { title: 'The system discloses customer details to an unauthorized party', lossLinks: [L3] })
  const H51 = A('hazard', { title: 'Customer details disclosed to another customer', parent: H5 })
  const H52 = A('hazard', { title: 'Customer details disclosed to an outsider (a visitor without account, or a third party that does not need them)', parent: H5 })
  const H53 = A('hazard', { title: 'A session is authenticated as a customer who is not using it', parent: H5 })
  const H6 = A('hazard', { title: 'The system incorrectly handles a refund', lossLinks: [L1, L2] })
  const H61 = A('hazard', { title: 'No refund is issued for a returned item', parent: H6, lossLinks: [L1] })
  const H62 = A('hazard', { title: 'A refund is issued for a non-existing or unpaid order (including refunding the same order multiple times)', parent: H6, lossLinks: [L2] })
  const H63 = A('hazard', { title: 'A refund is issued when no / a wrong / damaged item is returned', parent: H6, lossLinks: [L2] })
  const hz = (h: Id<'hazard'>, title: string) => A('constraint', { title, hazards: [h] })
  hz(H11, 'A paid order must be shipped')
  hz(H12, 'Shipments must contain exactly the items ordered')
  hz(H13, "Shipments must go to the address the customer gave")
  hz(H21, 'Only orders that the customer completed may be shipped')
  hz(H22, 'An order must be shipped at most once')
  hz(H23, 'Only orders paid in full may be shipped')
  hz(H31, 'A customer must never be charged more than the amount due')
  hz(H32, 'A payment must be charged to the customer who placed the order')
  hz(H4, 'Customers must always be able to place an order')
  hz(H51, "A customer must only be shown their own orders and details: access to an order or to customer details requires a session authenticated as that customer")
  hz(H53, 'A session may be authenticated as a customer only when that customer is the one using it')
  hz(H52, 'Nothing about a customer may be shown without an authenticated session, and only the personal data needed for payment and shipping may leave the shop')
  hz(H61, 'A returned item must be refunded')
  hz(H62, 'An order may be refunded only up to the amount paid')
  hz(H63, 'Only an intact returned item may be refunded')

  /* ---- domain model. Who ordered what, what was shipped where, who paid, what was refunded or returned are entities and relationships between
     them (time-varying predicates), not flags on the order; addresses are values of a symbolic type that can only be compared; amounts and
     statuses belong to the thing that has them (a payment has an amount and a status, an order is paid when a confirmed payment covers it). */
  const customer = A('entity', { title: 'Customer', many: true })
  const order = A('entity', { title: 'Order', many: true, description: 'The order as a business process, irrespective of what the database says.' })
  const product = A('entity', { title: 'Product', many: true })
  const shipment = A('entity', { title: 'Shipment', many: true, description: 'One parcel that leaves the warehouse. An order may (wrongly) lead to none, one or several.' })
  const payment = A('entity', { title: 'Payment', many: true, description: 'Money taken from a customer for an order, through the payment provider.' })
  const refund = A('entity', { title: 'Refund', many: true, description: 'Money paid back for a payment.' })
  const session = A('entity', { title: 'Session', many: true, description: 'A visit to the web site: who is actually using it (a customer, or someone without an account) and who the shop has authenticated it as.' })
  const ret = A('entity', { title: 'Return', many: true, description: 'An item the customer sends back.' })
  const shop = A('entity', { title: 'Shop' })
  b.update((p) => defineSymbolicType(p, 'Address', { ordered: false, unique: false, monotonic: false, sequential: false }))
  b.update((p) => defineRangeType(p, 'Euro', { min: 0, max: 1000, unit: '€' }))
  b.update((p) => defineEnumType(p, 'Order status', ['being composed', 'placed', 'shipped', 'closed', 'cancelled']))
  b.update((p) => defineEnumType(p, 'Shared data', ['only what is needed', 'all personal details']))
  const eur = { type: 'range' as const, unit: '€', min: 0, max: 1000, rangeType: 'Euro' }
  const bool = { type: 'boolean' as const }
  const address = { type: 'symbolic' as const, symbolicType: 'Address' }
  const READS: Record<string, string> = {
    'placed by': '{1} was placed by {2}', 'charged to': '{1} is charged to {2}', 'operated by': '{1} is used by {2}',
    'authenticated as': '{1} is logged in as {2}', 'has seen details of': '{1} has shown the details of {2}',
  }
  const rel = (title: string, from: Id<'entity'>, to: Id<'entity'>, fromCard: string, toCard: string, description = '') => A('relationship', { title, description, reading: READS[title] ?? '', ends: relEnds(from, to, fromCard, toCard) })
  const rP = (r: Id<'relationship'>) => predicateOf(b.project, r)!.id as Id<'variable'>
  const vPlacedBy = rP(rel('placed by', order, customer, '*', '1'))
  const vIncludes = rP(rel('includes', order, product, '*', '*', 'The items the customer ordered.'))
  const vFul = rP(rel('fulfils', shipment, order, '*', '1'))
  const vContains = rP(rel('contains', shipment, product, '*', '*'))
  const vPays = rP(rel('pays for', payment, order, '*', '1'))
  const vCharged = rP(rel('charged to', payment, customer, '*', '1', 'The customer whose money is taken.'))
  const vOperated = rP(rel('operated by', session, customer, '*', '0..1', 'The person actually using the session (none: a visitor without an account). Ground truth, not what the shop believes.'))
  const vAuth = rP(rel('authenticated as', session, customer, '*', '0..1', 'The customer the shop recorded for the session (none: not logged in).'))
  const vSeen = rP(rel('has seen details of', session, customer, '*', '*', 'The personal details (name, address, orders) of the customer were shown in the session.'))
  const vRefunds = rP(rel('refunds', refund, payment, '*', '1'))
  const vReturns = rP(rel('returns an item of', ret, order, '*', '1'))
  const oStatus = A('variable', { title: 'Order status', parent: order, states: ['being composed', 'placed', 'shipped', 'closed', 'cancelled'], enumType: 'Order status', definition: 'Being composed: the customer is still adding items and details. Placed: the customer confirmed the order. Closed: completed. Cancelled: abandoned or called off.' })
  const oDue = A('variable', { title: 'Amount due', parent: order, ...eur, definition: 'The correct total for the items and delivery that the customer ordered.' })
  const oAddr = A('variable', { title: 'Delivery address', parent: order, ...address, definition: 'The address the customer gave for this order.' })
  const pStatus = A('variable', { title: 'Payment status', parent: payment, states: ['initiated', 'confirmed', 'cancelled'], definition: 'Initiated: asked of the payment provider. Confirmed: the provider reported the money received. Cancelled: the payment failed or was called off.' })
  const pAmt = A('variable', { title: 'Payment amount', parent: payment, ...eur })
  const rAmt = A('variable', { title: 'Refund amount', parent: refund, ...eur })
  const rCond = A('variable', { title: 'Condition of returned item', parent: ret, states: ['returned intact', 'returned wrong, damaged or missing'] })
  const sDest = A('variable', { title: 'Destination', parent: shipment, ...address, definition: 'The address on the label of the parcel.' })
  const cShared = A('variable', { title: 'Data given to third parties', parent: customer, states: ['only what is needed', 'all personal details'], enumType: 'Shared data', definition: 'What the payment provider and the carrier receive about this customer.' })
  const pStock = A('variable', { title: 'Stock', parent: product, states: ['in stock', 'out of stock'] })
  const pListed = A('variable', { title: 'Listed in catalog', parent: product, ...bool })
  const pPromo = A('variable', { title: 'Promotion active', parent: product, ...bool })
  const pAllowed = A('variable', { title: 'Promotion allowed', parent: product, ...bool, definition: 'Whether this item may be discounted.' })
  const sOpen = A('variable', { title: 'Ordering possible', parent: shop, ...bool, definition: 'A customer can place an order right now.' })
  for (const v of [oAddr, sDest]) b.update((p) => updateItem(p, v, { symbolicType: 'Address' }))

  /* ---- control structure */
  const marketing = A('node', { title: 'Marketing', role: 'controller', entities: [shop], description: 'Marketing controls the customer, or at least tries to: the intent matters, not whether it succeeds.' })
  const cust = A('node', { title: 'Customer', role: 'controller', entities: [customer, session] })
  const oc = A('node', { title: 'Order controller', role: 'controller', description: 'Works with a process model of the order, based on what it reads from the order database (modelled as a sensor). Could be refined into payment / shipping / refund controllers.' })
  const info = A('node', { title: 'Customer information controller', role: 'controller', description: 'Added: shows order history and account details (slides: "we could add a new controller with explicit actions, e.g. display order history").' })
  const pOrder = A('node', { title: 'Order', role: 'process', entities: [order], description: 'The state of the actual (abstract) order as a business process, irrespective of what the database says.' })
  const pPay = A('node', { title: 'Payment', role: 'process', entities: [order, payment, refund] })
  const pWare = A('node', { title: 'Warehouse & shipping', role: 'process', entities: [order, product, shipment, ret] })
  const pAcct = A('node', { title: 'Customer account pages', role: 'process', entities: [customer, session, order] })

  const caBrowse = A('ca', { title: 'Browse catalog', from: marketing, to: cust, actuator: 'Website', duration: 'continuous', notApplicable: [{ guide: 'too-early-late', reason: 'Not time-critical: the catalog is browsed whenever the customer wants.' }, { guide: 'stopped-too-soon', reason: 'No hazard from a catalog shown for a shorter or longer time.' }] })
  const caPromo = A('ca', { title: 'Offer promotion', from: marketing, to: cust, actuator: 'Website', duration: 'continuous', notApplicable: [{ guide: 'not-provided', reason: 'Not offering a promotion hurts no one.' }, { guide: 'too-early-late', reason: 'The timing of a promotion is not safety-relevant.' }] })
  const caPlace = A('ca', { title: 'Place order', from: cust, to: oc, actuator: 'Website', duration: 'continuous', description: 'Abstraction: a single action with a duration (adding items to the basket, providing payment details and confirming the order).' })
  const caRefundReq = A('ca', { title: 'Apply for refund', from: cust, to: oc, actuator: 'Website', duration: 'instantaneous', notApplicable: [{ guide: 'not-provided', reason: 'A customer who does not ask for a refund loses nothing.' }] })
  A('ca', { title: 'Add order', from: oc, to: pOrder, actuator: 'OrderDB', duration: 'instantaneous', notApplicable: [{ guide: 'not-provided', reason: 'Slides: not important for the current hazards.' }, { guide: 'provided', reason: 'Slides: not important for the current hazards.' }, { guide: 'too-early-late', reason: 'Slides: not important for the current hazards.' }] })
  const caStatus = A('ca', { title: 'Update order status', from: oc, to: pOrder, actuator: 'OrderDB', duration: 'instantaneous', description: 'The slides call it unimportant and omit its UCAs; the solver (see Validation) disagrees: it can close an order that was paid but never shipped.' })
  const caPay = A('ca', { title: 'Initiate payment', from: oc, to: pPay, actuator: 'Customer browser', duration: 'instantaneous', notApplicable: [{ guide: 'not-provided', reason: 'Slides: not initiating a payment is not hazardous for the current hazards.' }] })
  const caShip = A('ca', { title: 'Ship', from: oc, to: pWare, actuator: 'Intranet', duration: 'instantaneous' })
  const caRefund = A('ca', { title: 'Issue refund', from: oc, to: pPay, actuator: 'Payment provider', duration: 'instantaneous', description: 'Added: the slides only cover payments, not refunds.' })
  const caView = A('ca', { title: 'View order', from: info, to: pAcct, actuator: 'Website', duration: 'instantaneous', description: 'Added: shows an order, with the details of the customer who placed it, in a session.' })
  const caViewCust = A('ca', { title: 'View customer details', from: info, to: pAcct, actuator: 'Website', duration: 'instantaneous', description: "Added: shows a customer's personal details (name, address, order history) in a session." })
  const caAuth = A('ca', { title: 'Authenticate customer', from: info, to: pAcct, actuator: 'Website', duration: 'instantaneous', description: 'Added: records a session as authenticated as a customer, which is what access to orders and details is based on.' })
  const fbConfirm = A('feedback', { title: 'Order confirmation', from: oc, to: cust, sensor: 'E-mail' })
  const fbRetInstr = A('feedback', { title: 'Return instructions', from: oc, to: cust, sensor: 'E-mail' })
  const fbLatest = A('feedback', { title: 'Latest order status', from: oc, to: cust, sensor: 'Website' })
  const fbInterests = A('feedback', { title: 'Interests', from: cust, to: marketing, sensor: 'Clicks' })
  const fbStock = A('feedback', { title: 'Stock', from: pWare, to: marketing })
  const fbTrack = A('feedback', { title: 'Track & trace', from: pWare, to: cust, sensor: 'E-mail', description: 'Sent directly to the customer, without passing through the order controller: the missing feedback to the order controller may explain problems found later (e.g. shipping twice).' })
  const fbWeekly = A('feedback', { title: 'Weekly report', from: pWare, to: oc })
  const fbReturn = A('feedback', { title: 'Return received', from: pWare, to: oc, description: 'Added: the order controller needs to know what came back before it refunds.' })
  const fbStatus = A('feedback', { title: 'Order status', from: pOrder, to: oc, sensor: 'OrderDB' })
  const fbPay = A('feedback', { title: 'Payment confirmation or cancellation', from: pPay, to: oc, sensor: 'Customer browser' })
  const fbSession = A('feedback', { title: 'Login evidence', from: cust, to: info, sensor: 'Session', description: 'What the session shows about who is using it (credentials, session token).' })
  const fbOwner = A('feedback', { title: 'Order owner', from: pOrder, to: info, sensor: 'OrderDB' })
  void [fbInterests, fbConfirm, fbRetInstr]

  // signals (and, through them, beliefs of the receiving controller)
  const sig = (fb: Id<'feedback'>, ...vars: Id<'variable'>[]) => vars.forEach((v) => b.update((p) => addSignal(p, fb, v).project))
  sig(fbStatus, oStatus, oDue, oAddr)
  sig(fbPay, pStatus, pAmt, vPays, vCharged, rAmt, vRefunds)
  sig(fbWeekly, vFul, vContains, sDest)
  sig(fbReturn, vReturns, rCond)
  sig(fbLatest, oStatus, oDue, vPays, pStatus, pAmt, vFul, vRefunds)
  sig(fbTrack, vFul)
  sig(fbConfirm, vIncludes, pStock)
  sig(fbStock, pStock)
  sig(fbSession, vAuth, vOperated)
  sig(fbOwner, vPlacedBy, oStatus)
  b.update((p) => addSignal(p, fbStock, pListed).project)
  b.update((p) => addSignal(p, fbStock, pPromo).project)
  b.update((p) => addSignal(p, fbStock, pAllowed).project)
  b.update((p) => addSignal(p, fbStock, sOpen).project)

  /* ---- operations (what the control actions and the environment do to the domain) */
  const op = <K extends 'controller' | 'environment'>(title: string, params: { name: string; entity: Id<'entity'> | '' ; data?: ReturnType<typeof typeSpec> }[], pre: Expr | null, post: Expr[], source: K = 'controller' as K) =>
    A('operation', { title, params: params as never, pre, post, source })
  const ordP = { name: 'order', entity: order }, custP = { name: 'customer', entity: customer }, prodP = { name: 'product', entity: product }
  const valP = (name: string, spec: Parameters<typeof typeSpec>[0]) => ({ name, entity: '' as const, data: typeSpec({ ...spec, states: spec?.states ?? [] }) })
  const O = 'order', C = 'customer', P = 'product'
  const dataP = valP('data', { type: 'enum', states: ['only what is needed', 'all personal details'], enumType: 'Shared data' })
  const leaks = ite(eq(param('data'), val('all personal details')), val('all personal details'), val('only what is needed'))
  const payP = { name: 'payment', entity: payment }, refP = { name: 'refund', entity: refund }, retP = { name: 'ret', entity: ret }, shpP = { name: 'shipment', entity: shipment }
  const fresh = (name: string, ent: Id<'entity'>, r: Id<'variable'>) => none('x', ent, is(r, 'true', name, 'x'))
  const shippedPre = some('x', shipment, is(vFul, 'true', 'x', O))
  const opPlace = op('Place order', [ordP, custP, prodP, valP('address', address)], is(oStatus, 'being composed', O), [
    eq(primed(oStatus, O), val('placed')),
    eq(primed(vPlacedBy, O, C), val('true')),
    eq(primed(vIncludes, O, P), val('true')),
    eq(primed(oAddr, O), param('address')),
  ])
  const opPay = op('Initiate payment', [ordP, payP, custP, valP('amount', eur), dataP], and(ge(param('amount'), num(0)), fresh('payment', order, vPays)), [
    eq(primed(vPays, 'payment', O), val('true')),
    eq(primed(vCharged, 'payment', C), val('true')),
    eq(primed(pAmt, 'payment'), param('amount')),
    eq(primed(pStatus, 'payment'), val('initiated')),
    eq(primed(cShared, C), leaks),
  ])
  const opShip = op('Ship order', [ordP, shpP, prodP, custP, valP('address', address), dataP], fresh('shipment', order, vFul), [
    eq(primed(vFul, 'shipment', O), val('true')),
    eq(primed(vContains, 'shipment', P), val('true')),
    eq(primed(sDest, 'shipment'), param('address')),
    eq(primed(cShared, C), leaks),
  ])
  const opStatus = op('Update order status', [ordP, valP('status', { type: 'enum', states: ['being composed', 'placed', 'shipped', 'closed', 'cancelled'], enumType: 'Order status' })], null, [eq(primed(oStatus, O), param('status'))])
  const opRefund = op('Issue refund', [refP, payP, valP('amount', eur)], and(ge(param('amount'), num(0)), fresh('refund', payment, vRefunds)), [
    eq(primed(vRefunds, 'refund', 'payment'), val('true')),
    eq(primed(rAmt, 'refund'), param('amount')),
  ])
  const sesP = { name: 'session', entity: session }
  // What the function shows is determined by its parameters; whether the session may see it is the access control the shop must add (the UCAs show where it is missing).
  const opView = op('View order', [sesP, ordP, custP], is(vPlacedBy, 'true', O, C), [eq(primed(vSeen, 'session', C), val('true'))])
  const opViewCust = op('View customer details', [sesP, custP], null, [eq(primed(vSeen, 'session', C), val('true'))])
  const opAuth = op('Authenticate customer', [sesP, custP], fresh('session', customer, vAuth), [eq(primed(vAuth, 'session', C), val('true'))])
  op('Person starts a session', [sesP, custP], fresh('session', customer, vOperated), [eq(primed(vOperated, 'session', C), val('true'))], 'environment')
  const opList = op('List product', [prodP], null, [eq(primed(pListed, P), val('true'))])
  const opPromo = op('Offer promotion', [prodP], null, [eq(primed(pPromo, P), val('true'))])
  op('Item goes out of stock', [prodP], is(pStock, 'in stock', P), [eq(primed(pStock, P), val('out of stock'))], 'environment')
  op('Customer returns an item', [retP, ordP], and(shippedPre, fresh('ret', order, vReturns)), [eq(primed(vReturns, 'ret', O), val('true')), oneOf(primed(rCond, 'ret'), 'returned intact', 'returned wrong, damaged or missing')], 'environment')
  op('Payment provider confirms', [payP], is(pStatus, 'initiated', 'payment'), [eq(primed(pStatus, 'payment'), val('confirmed'))], 'environment')
  op('Payment fails or is cancelled', [payP], is(pStatus, 'initiated', 'payment'), [eq(primed(pStatus, 'payment'), val('cancelled'))], 'environment')
  for (const [ca, o] of [[caPlace, opPlace], [caPay, opPay], [caShip, opShip], [caStatus, opStatus], [caRefund, opRefund], [caView, opView], [caViewCust, opViewCust], [caAuth, opAuth], [caBrowse, opList], [caPromo, opPromo]] as const) b.set(ca, { operation: o })

  /* ---- hazard conditions (leaf hazards) */
  const q = (name: string, ...body: Expr[]) => some(name, order, and(...body))
  const pays = (p: string, o: string) => is(vPays, 'true', p, o)
  const confirmed = (p: string) => is(pStatus, 'confirmed', p)
  const paidInFull = (o: string) => some('p', payment, and(pays('p', o), confirmed('p'), ge(variable(pAmt, 'p'), variable(oDue, o))))
  const paidAny = (o: string) => some('p', payment, and(pays('p', o), confirmed('p')))
  const unpaid = (o: string) => not(paidInFull(o))
  const refundedP = (p: string) => some('r', refund, is(vRefunds, 'true', 'r', p))
  const refunded = (o: string) => some('p', payment, and(pays('p', o), refundedP('p')))
  const intactReturn = (o: string) => some('t', ret, and(is(vReturns, 'true', 't', o), is(rCond, 'returned intact', 't')))
  const ful = (s: string, o: string) => is(vFul, 'true', s, o)
  const shipped = (o: string) => some('s', shipment, ful('s', o))
  const unshipped = (o: string) => none('s', shipment, ful('s', o))
  const inShipment = (s: string, p: string) => is(vContains, 'true', s, p)
  const ordered = (o: string, p: string) => is(vIncludes, 'true', o, p)
  const outOfStock = (o: string) => some('p', product, and(ordered(o, 'p'), is(pStock, 'out of stock', 'p')))
  const forShipment = (...body: Expr[]) => q('o', some('s', shipment, and(ful('s', 'o'), ...body)))
  const stuck = (o: string) => or(is(oStatus, 'closed', o), is(oStatus, 'cancelled', o), outOfStock(o))
  const wrongItems = (s: string, o: string) => some('p', product, or(and(inShipment(s, 'p'), not(ordered(o, 'p'))), and(ordered(o, 'p'), not(inShipment(s, 'p')))))
  const wrongDest = (s: string, o: string) => ne(variable(sDest, s), variable(oAddr, o))
  const correct = (s: string, o: string) => and(ful(s, o), eq(variable(sDest, s), variable(oAddr, o)), every('p', product, and(implies(inShipment(s, 'p'), ordered(o, 'p')), implies(ordered(o, 'p'), inShipment(s, 'p')))))
  const noneCorrect = (o: string) => none('s', shipment, correct('s', o))
  // H1 as a whole: a paid order without a correct shipment that either can no longer be fulfilled or was shipped wrongly
  b.set(H1, { when: q('o', paidInFull('o'), noneCorrect('o'), or(stuck('o'), shipped('o'))) })
  b.set(H11, { when: q('o', paidInFull('o'), unshipped('o'), stuck('o')) })
  b.set(H12, { when: q('o', paidInFull('o'), noneCorrect('o'), some('s', shipment, and(ful('s', 'o'), wrongItems('s', 'o')))) })
  b.set(H13, { when: q('o', paidInFull('o'), noneCorrect('o'), some('s', shipment, and(ful('s', 'o'), wrongDest('s', 'o')))) })
  const h21 = forShipment(is(oStatus, 'being composed', 'o')), h22 = q('o', some('p', product, and(ordered('o', 'p'), ge(count('s', shipment, and(ful('s', 'o'), inShipment('s', 'p'))), num(2))))), h23 = forShipment(unpaid('o'))
  // H2 as a whole: something is shipped for an order that was not placed, not paid in full, or that already has a shipment of the same item
  b.set(H2, { when: q('o', shipped('o'), or(is(oStatus, 'being composed', 'o'), unpaid('o'), some('p', product, and(ordered('o', 'p'), ge(count('s', shipment, and(ful('s', 'o'), inShipment('s', 'p'))), num(2)))))) })
  b.set(H21, { when: h21 }); b.set(H22, { when: h22 }); b.set(H23, { when: h23 })
  const h31 = q('o', or(some('p', payment, and(pays('p', 'o'), confirmed('p'), gt(variable(pAmt, 'p'), variable(oDue, 'o')))), ge(count('p', payment, and(pays('p', 'o'), confirmed('p'))), num(2))))
  const h32 = q('o', some('p', payment, some('c', customer, and(pays('p', 'o'), is(vCharged, 'true', 'p', 'c'), is(vPlacedBy, 'false', 'o', 'c')))))
  b.set(H3, { when: or(h31, h32) }); b.set(H31, { when: h31 }); b.set(H32, { when: h32 })
  b.set(H4, { when: is(sOpen, 'false') })
  const seenBy = (...body: Expr[]) => some('s', session, some('c', customer, and(is(vSeen, 'true', 's', 'c'), is(vOperated, 'false', 's', 'c'), ...body)))
  const h51 = seenBy(some('x', customer, is(vOperated, 'true', 's', 'x'))), h52 = or(seenBy(none('x', customer, is(vOperated, 'true', 's', 'x'))), some('c', customer, is(cShared, 'all personal details', 'c')))
  const h53 = some('s', session, some('c', customer, and(is(vAuth, 'true', 's', 'c'), is(vOperated, 'false', 's', 'c'))))
  b.set(H5, { when: or(h51, h52, h53) }); b.set(H51, { when: h51 }); b.set(H52, { when: h52 }); b.set(H53, { when: h53 })
  const h61 = q('o', intactReturn('o'), paidAny('o'), not(refunded('o')), is(oStatus, 'closed', 'o'))
  const h62 = q('o', some('p', payment, and(pays('p', 'o'), or(isNot(pStatus, 'confirmed', 'p'), some('r', refund, and(is(vRefunds, 'true', 'r', 'p'), gt(variable(rAmt, 'r'), variable(pAmt, 'p')))), ge(count('r', refund, is(vRefunds, 'true', 'r', 'p')), num(2))))))
  const h63 = q('o', refunded('o'), not(intactReturn('o')))
  b.set(H6, { when: or(h61, h62, h63) }); b.set(H61, { when: h61 }); b.set(H62, { when: h62 }); b.set(H63, { when: h63 })

  /* ---- UCAs. Contexts say when the action is unsafe; what is wrong with a parameter (amount, address, …) stays in words. */
  const words = (t: string) => inWords(t)
  const U = (ca: Id<'ca'>, guide: 'not-provided' | 'provided' | 'too-early-late' | 'stopped-too-soon', hazards: Id<'hazard'>[], when: Expr | null, constraint: string, extra: { context?: string; override?: string } = {}) =>
    A('uca', { ca, guide, hazards, when, constraint, ...extra })
  const composing = q('o', is(oStatus, 'being composed', 'o'))
  // Order controller: Initiate payment
  const u21 = U(caPay, 'provided', [H32], words('the payment charges a different customer than the one that placed the order'), 'The order controller must charge only the customer who placed the order')
  const u22 = U(caPay, 'provided', [H23, H31], words('the amount does not match the order'), 'The order controller must initiate payment only for the amount due')
  const u23 = U(caPay, 'provided', [H31], q('o', paidInFull('o')), 'The order controller must not initiate a payment for an order that is already paid in full', { override: 'Order controller initiates a payment for an order that is already paid in full' })
  const u24 = U(caPay, 'provided', [H52], words('too much personal information is given to the payment handler'), 'The order controller must give the payment handler only the data needed to charge the customer')
  const u25 = U(caPay, 'too-early-late', [H23, H31], composing, 'The order controller must initiate payment only after the customer completed the order', { override: 'Order controller initiates a payment while the customer is still composing the order' })
  // Ship
  const u31 = U(caShip, 'not-provided', [H11], q('o', is(oStatus, 'placed', 'o'), paidInFull('o'), unshipped('o')), 'The order controller must ship every completed order that is paid in full', { override: 'Order controller does not ship an order that is placed and paid in full and has not been shipped yet' })
  const u32 = U(caShip, 'provided', [H12, H13], words('the ship command has an incorrect item list or customer address'), 'The ship command must contain exactly the ordered items and the customer address')
  const u33 = U(caShip, 'provided', [H22], q('o', shipped('o')), 'The order controller must give at most one ship command per order', { override: 'Order controller ships an order that already has a shipment' })
  const u34 = U(caShip, 'provided', [H52], words('the ship command contains too much personal information'), 'The ship command must contain only the data the warehouse needs')
  const u35 = U(caShip, 'too-early-late', [H12, H13], composing, 'The order controller must not ship before the customer finished placing the order', { override: 'Order controller ships an order while the customer is still composing it' })
  const u36 = U(caShip, 'too-early-late', [H21], composing, 'The order controller must not ship before the customer finished placing the order', { override: 'Order controller ships an order that the customer never finished' })
  const u37 = U(caShip, 'too-early-late', [H23], q('o', is(oStatus, 'placed', 'o'), unpaid('o')), 'The order controller must not ship an order that is not (fully) paid', { override: 'Order controller ships an order that is placed but not paid in full' })
  // Customer
  const u41 = U(caPlace, 'not-provided', [H4], words('the customer wanted to order an item'), 'The customer must be able to provide the place-order action whenever they want to order')
  const u42 = U(caPlace, 'provided', [H12, H13], words('the order has an incorrect item list or delivery address'), 'The order must contain what the customer wants and where they want it delivered')
  const u43 = U(caPlace, 'too-early-late', [H11], q('o', is(oStatus, 'being composed', 'o'), outOfStock('o')), 'The customer must not place an order for an item that is no longer in stock', { override: 'Customer places an order for an item that is out of stock' })
  const u44 = U(caPlace, 'stopped-too-soon', [H4], words('the order was complete and the customer did not finish placing it'), 'The customer must be able to finish placing a complete order')
  const u51 = U(caRefundReq, 'provided', [H62], q('o', refunded('o')), 'A customer must not be able to apply for a refund of an order that was already refunded', { override: 'Customer applies for a refund of an order that was already refunded' })
  const u52 = U(caRefundReq, 'too-early-late', [H62], q('o', or(is(oStatus, 'being composed', 'o'), unpaid('o'))), 'A customer must not be able to apply for a refund before the order was finished or paid', { override: 'Customer applies for a refund of an order that is not finished or not paid in full' })
  // Marketing
  const u61 = U(caBrowse, 'not-provided', [H4], some('p', product, and(is(pStock, 'in stock', 'p'), is(pListed, 'false', 'p'))), 'Marketing must show every item that is in stock, so the customer can order it', { override: 'Marketing does not show an item that is in stock' })
  const u62 = U(caBrowse, 'provided', [H11], some('p', product, and(is(pStock, 'out of stock', 'p'), is(pListed, 'true', 'p'))), 'Marketing must not show items that are not in stock and cannot be delivered', { override: 'Marketing shows an item that is out of stock' })
  const u71 = U(caPromo, 'provided', [H23], some('p', product, and(is(pPromo, 'true', 'p'), is(pAllowed, 'false', 'p'))), 'Marketing must not offer a promotion for an item that must not be discounted', { override: 'Marketing offers a promotion on an item that must not be discounted' })
  const u72 = U(caPromo, 'stopped-too-soon', [H11], some('p', product, and(is(pPromo, 'true', 'p'), is(pStock, 'out of stock', 'p'))), 'Marketing must stop a promotion when the item is out of stock and cannot be delivered', { override: 'Marketing keeps offering a promotion for an item when that item is no longer in stock and cannot be delivered' })
  // Added: refund, order history
  const u81 = U(caRefund, 'not-provided', [H61], q('o', intactReturn('o'), paidAny('o'), not(refunded('o'))), 'The order controller must refund a paid order whose item came back intact', { override: 'Order controller does not refund a paid order whose item came back intact' })
  const u82 = U(caRefund, 'provided', [H63], q('o', paidAny('o'), not(intactReturn('o'))), 'The order controller must not refund an order when no intact item was returned', { override: 'Order controller refunds a paid order for which no intact item came back' })
  const u83 = U(caRefund, 'provided', [H62], q('o', refunded('o')), 'The order controller must not refund an order that was already refunded', { override: 'Order controller refunds an order that was already refunded' })
  const ses = (...body: Expr[]) => some('s', session, some('c', customer, and(...body)))
  const u91 = U(caView, 'provided', [H51, H52], some('s', session, some('o', order, some('c', customer, and(is(vPlacedBy, 'true', 'o', 'c'), is(vAuth, 'false', 's', 'c'))))), 'The order may be shown only in a session authenticated as the customer who placed it', { override: 'Customer information controller shows an order in a session that is not logged in as the customer who placed it' })
  const u92 = U(caView, 'provided', [H51], some('s', session, some('o', order, some('c', customer, and(is(vPlacedBy, 'true', 'o', 'c'), is(vAuth, 'true', 's', 'c'), is(vOperated, 'false', 's', 'c'))))), 'The order may be shown only to the customer who placed it, not to someone merely authenticated as them', { override: 'Customer information controller shows an order in a session that is logged in as the customer who placed it but is used by someone else' })
  const u93 = U(caViewCust, 'provided', [H51, H52], ses(is(vAuth, 'false', 's', 'c')), 'Customer details may be shown only in a session authenticated as that customer', { override: 'Customer information controller shows customer details in a session that is not logged in as that customer' })
  const u94 = U(caViewCust, 'provided', [H51], ses(is(vAuth, 'true', 's', 'c'), is(vOperated, 'false', 's', 'c')), 'Customer details may be shown only to the customer themself, not to someone merely authenticated as them', { override: 'Customer information controller shows customer details in a session that is logged in as that customer but is used by someone else' })
  const u95 = U(caAuth, 'provided', [H53], ses(is(vOperated, 'false', 's', 'c'), is(vAuth, 'false', 's', 'c')), 'A session may be authenticated as a customer only when that customer is using it', { override: 'Customer information controller logs a session in as a customer who is not the one using it' })

  /* ---- loss scenarios (from the slides: type A = why the UCA occurs, type B = why the action is not executed properly) */
  const S = (uca: Id<'uca'>, cause: Parameters<typeof A<'scenario'>>[1] extends infer I ? (I extends { cause?: infer C } ? NonNullable<C> : never) : never, title: string, element?: Id<'node' | 'feedback' | 'ca'>, adversarial = false) => A('scenario', { uca, cause, title, adversarial, ...(element ? { element } : {}) })
  const s21a = S(u21, 'control-algorithm', 'Race condition: two customers place an order simultaneously and the order controller mixes up their payment requests so that one customer pays for the order of the other (e.g. because both payment requests get the same ID)', oc)
  S(u21, 'process-model', 'The order controller believes the order was placed by a different customer and charges that customer: the order carries wrong customer information (e.g. the ID of another customer), or none, and the last customer who placed an order is charged again (most likely when payment is automatic, e.g. a saved credit card)', oc)
  const s22a = S(u22, 'feedback', 'The order controller does not receive the correct prices and must trust the total in the order; an adversary lowered the total price in the order request', oc, true)
  S(u22, 'control-algorithm', "Race condition: a customer places two orders at the same time and their payment requests get mixed up (same ID), so one payment request serves the other order. Exploit: pay little for an expensive order by simultaneously placing a cheap one and paying only the cheap one", oc, true)
  const s22c = A('scenario', { scenarioType: 'ca', ca: caPay, hazards: [H23, H31], cause: 'delivery', element: caPay, adversarial: true, title: 'An adversary tampers with the initiate-payment action (it passes through the customer\'s browser) and replaces the amount to be paid by a lower one' })
  const s37 = S(u37, 'process-model', 'An order was placed but not paid, yet the order controller believes it was paid and ships it. An adversary can cause this belief by injecting a false payment confirmation after payment was initiated (but not completed)', oc, true)
  const s51a = S(u51, 'feedback', "The customer already received a refund but requests it again, believing it was not refunded: the 'latest order status' feedback does not show the refund yet because the status was not updated between the two requests", cust)
  S(u51, 'control-algorithm', 'The (adversarial) customer intentionally requests the refund twice; the order controller is not aware that a previous refund is already under way and issues a second one', oc, true)
  const s51c = A('scenario', { scenarioType: 'ca', ca: caRefundReq, hazards: [H62], cause: 'delivery', element: caRefundReq, adversarial: true, title: "An adversary replays an earlier refund request of a customer but replaces the account information to refund to with one the adversary owns" })

  /* ---- requirements / mitigations (ours, derived from the scenarios) */
  const R = (title: string, src: Id<'scenario' | 'uca'>, type: 'requirement' | 'mitigation' = 'requirement') => A('requirement', { title, sources: [src], type })
  R('Give every order and every payment request a unique, unguessable ID that binds the customer, the order and the amount; never take the customer from the last request', s21a)
  R('The order controller shall look up the amount due on the server side (price list) and ignore any amount in the customer\'s request', s22a)
  R('Protect the integrity of the payment request (server-side signature or direct server-to-provider call) so the customer\'s browser cannot change it', s22c)
  R('Treat a payment as confirmed only after a signed confirmation from the payment provider for that payment ID; ignore other confirmations', s37)
  R('Record a refund request atomically: a second request for the same order must see the first (idempotent refund by order ID)', s51a)
  R('Refund only to the payment instrument that paid, never to account data in the refund request', s51c)
  R('Show an order as "refund in progress" as soon as a refund request is accepted', u51, 'mitigation')
  A('assumption', { title: 'Payment is handled by an external payment provider that the order controller reaches through the customer\'s browser', about: [pPay] })
  A('assumption', { title: 'Financial reporting (loss of financial information, hazard "cannot produce a correct financial report") is outside the considered system', notes: 'The slides list it as L5 / H7 and question whether it belongs here.' })
  void [u23, u24, u25, u31, u32, u33, u34, u35, u36, u41, u42, u43, u44, u52, u61, u62, u71, u72, u81, u82, u83, u91, u92, u93, u94, u95, mention, isNot]
  return b.project
}
