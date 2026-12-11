/-!
# HazardFox: the core expression language

Mirrors `src/model/expr/ast.ts` (syntax) and `src/model/lang/eval.ts` (semantics), restricted to the
*core*: every other construct of the implementation is a shorthand (`Hazardfox/Derived.lean`).
Types are not modelled here (typing only rules out expressions; see formal/hazardfox.tex §3).
Numbers are rationals in base units (the implementation uses seconds for every time unit).
-/
namespace Hazardfox

/-- Values; `unk` is the unknown value `?`. Enumeration states and symbols are both `sym`. -/
inductive Val where
  | unk
  | bool (b : Bool)
  | num (q : Rat)
  | sym (s : String)
  deriving DecidableEq, Repr

/-- Three-valued truth (Kleene): `none` is unknown. -/
abbrev Kl := Option Bool

namespace Kl
def not : Kl → Kl
  | none => none
  | some b => some (!b)

def and : Kl → Kl → Kl
  | some false, _ => some false
  | _, some false => some false
  | some true, some true => some true
  | _, _ => none

def or : Kl → Kl → Kl
  | some true, _ => some true
  | _, some true => some true
  | some false, some false => some false
  | _, _ => none

def andList (xs : List Kl) : Kl := xs.foldr and (some true)
def orList (xs : List Kl) : Kl := xs.foldr or (some false)
end Kl

def Val.asB : Val → Kl
  | .bool b => some b
  | _ => none

def Kl.val : Kl → Val
  | none => .unk
  | some b => .bool b

@[simp] theorem asB_val (k : Kl) : (Kl.val k).asB = k := by cases k <;> rfl

abbrev Name := String
abbrev Inst := String

/-- Bindings bind instance names to (entity, instance) pairs, innermost first. -/
abbrev Bindings := List (Name × Nat × Inst)

def Bindings.lookup (β : Bindings) (n : Name) : Option Inst := (β.find? (·.1 == n)).map (·.2.2)

/-- A *lane*: a variable at particular instances (`Speed@t1`): `ns[k]` names the instance at end `k` of the
variable's owner, `""` an end with a single instance. Every end with many instances is named: there is no lane for
"all instances". -/
structure Lane where
  var : Nat
  ns : List Inst
  deriving DecidableEq

/-- A *state* gives a value to lanes; a lane without a value has the value `Val.unk`. -/
abbrev State := Lane → Val

/-- Everything an expression reads: step `i` of a trace, the state after an operation (`next`, for
`x'`), the instance names it uses, and the rest of the model. -/
structure Model where
  /-- the state at step `i` (values carried forward) -/
  state : Nat → State
  /-- the state an operation leads to from step `i`: postconditions only -/
  next : Nat → State
  /-- the lanes the trace carries -/
  lanes : List Lane
  /-- the entity at each end of variable `x` (a signal or belief has the ends of the world variable it is about):
  lane `⟨x, ns⟩` names an instance of `ends x [k]` at `ns[k]` -/
  ends : Nat → List Nat
  /-- the other places the trace uses an instance name, with the entity there: `(entity, name)` for an argument
  of an event, or a sort the trace gives the name (a lane end is already in `lanes`) -/
  uses : List (Nat × Inst)
  time : Nat → Option Rat
  /-- seconds since event `ev` last occurred, at step `i` -/
  since : Nat → Nat → Option Rat
  /-- `isA e' e`: entity `e'` is `e` or one of its specialisations -/
  isA : Nat → Nat → Bool
  /-- the value of an operation or control-action parameter -/
  param : String → Val
  /-- a condition in words, as a boolean lane -/
  text : Nat → String → Val
  /-- the order of symbols and ordered enumerations; `none` for symbols that are not ordered -/
  ord : String → String → Option Bool
  /-- whether instance `n` exists at step `i` (the extent; always true for an instance of a permanent entity, and
  for a created one from the step that creates it until one deletes it). Never unknown. -/
  alive : Nat → Inst → Bool
  /-- the same after an operation from step `i` (postconditions only) -/
  aliveNext : Nat → Inst → Bool
  /-- variable `x` is a relationship (its predicate): it never holds for an instance that does not exist -/
  isRel : Nat → Bool

/-- The instances of entity `e` in the trace: every name it uses at `e` or at a specialisation of `e` (in a lane, or
in `uses`). An instance name is a typed constant: it belongs to the entities its uses give it and to all above them.
The set is the same at every step and does not depend on any value (a constant domain). -/
def Model.known (M : Model) (e : Nat) : List Inst :=
  let used := M.uses.filterMap fun (e', n) => if M.isA e' e && n != "" then some n else none
  let named := M.lanes.flatMap fun l =>
    (l.ns.zip (M.ends l.var)).filterMap fun (n, e') => if M.isA e' e && n != "" then some n else none
  (used ++ named).eraseDups

/-- The core syntax. -/
inductive Expr where
  | const (v : Val)
  | var (x : Nat) (ns : List Name) (primed : Bool)
  | name (n : Name)
  | param (p : String)
  | add (a b : Expr)
  | mul (a b : Expr)
  | div (a b : Expr)
  | eq (a b : Expr)
  | lt (a b : Expr)
  | not (a : Expr)
  | and (a b : Expr)
  | ite (c a b : Expr)
  | some (n : Name) (e : Nat) (body : Expr)
  | count (n : Name) (e : Nat) (body : Expr)
  /-- `n in E` (`n in E'` after an operation): the instance bound to `n` is one of `E` and exists -/
  | member (n : Name) (e : Nat) (primed : Bool)
  | prev (a : Expr)
  | heldFor (a : Expr)
  | heldGe (a d : Expr)
  | since (ev : Nat)
  | text (w : String)

def eqV : Val → Val → Kl
  | .unk, _ => none
  | _, .unk => none
  | a, b => some (a == b)

def ltV (ord : String → String → Option Bool) : Val → Val → Kl
  | .num a, .num b => some (decide (a < b))
  | .sym a, .sym b => ord a b
  | _, _ => none

def arith (f : Rat → Rat → Option Rat) : Val → Val → Val
  | .num a, .num b => (f a b).elim .unk .num
  | _, _ => .unk

/-- The lane a variable reads: each named end takes the instance bound to its name (an unbound name: `""`). An
instance that does not exist has no links and no values: a relationship is false for it, any other variable unknown. -/
def readLane (M : Model) (i x : Nat) (ns : List Name) (β : Bindings) (primed : Bool) : Val :=
  let l : Lane := ⟨x, ns.map fun n => if n == "" then "" else (β.lookup n).getD ""⟩
  let live := if primed then M.aliveNext i else M.alive i
  if l.ns.any (fun n => n != "" && !live n) then (if M.isRel x then .bool false else .unk)
  else if primed then M.next i l else M.state i l

/-- The instances a quantifier ranges over at step `i`: the instances of the entity in the trace that exist there,
whatever other names are bound to (two names may stand for the same instance; a condition that needs different ones
says `a ≠ b`, or `distinct`). With none, `some` is false. -/
def candidates (M : Model) (e : Nat) (_β : Bindings) (i : Nat) : List Inst := (M.known e).filter (M.alive i)

/-- Start time of the stretch in which the condition has held, scanning back from step `j` (exclusive) while
it keeps holding; `none` (unknown) as soon as a step's truth or time is unknown, since that step could lengthen
the stretch. -/
def back (ev : Nat → Kl) (t : Nat → Option Rat) (cur : Rat) : Nat → Option Rat
  | 0 => some cur
  | j + 1 => match ev j with
    | some true => (match t j with | none => none | some tj => back ev t tj j)
    | some false => some cur
    | none => none

/-- The condition is certainly true on steps `s..i`. -/
def allTrue (ev : Nat → Kl) (s i : Nat) : Bool := (List.range (i + 1 - s)).all fun k => ev (s + k) == some true
/-- The condition may be true on steps `s..i` (none of them is known false). -/
def noneFalse (ev : Nat → Kl) (s i : Nat) : Bool := (List.range (i + 1 - s)).all fun k => ev (s + k) != some false

/-- The condition is certainly true on `s..i`, and `tᵢ − tₛ ≥ d` (with `tᵢ = ti`). -/
def sureFrom (ev : Nat → Kl) (t : Nat → Option Rat) (d ti : Rat) (i s : Nat) : Bool :=
  allTrue ev s i && (match t s with | some ts => decide (d ≤ ti - ts) | none => false)
/-- The condition may be true on `s..i`, and `tᵢ − tₛ` may be at least `d`. -/
def mayFrom (ev : Nat → Kl) (t : Nat → Option Rat) (d ti : Rat) (i s : Nat) : Bool :=
  noneFalse ev s i && (match t s with | some ts => decide (d ≤ ti - ts) | none => true)

/-- ``The condition has held for at least `d` at step `i`'': true if it is certainly true on a stretch
`s..i` with `tᵢ − tₛ ≥ d`; false if no such stretch is even possible; otherwise unknown. -/
def heldGeV (ev : Nat → Kl) (t : Nat → Option Rat) (d : Rat) (i : Nat) : Val :=
  if d ≤ 0 then .bool true
  else if ev i = some false then .bool false
  else match t i with
    | none => .unk
    | some ti =>
      if (List.range (i + 1)).any (sureFrom ev t d ti i) then .bool true
      else if (List.range (i + 1)).any (mayFrom ev t d ti i) then .unk
      else .bool false

/-- Value of an expression at step `i` under the bindings `β` (unknown = `Val.unk`). -/
def eval (M : Model) : Bindings → Expr → Nat → Val
  | _, .const v, _ => v
  | β, .var x ns p, i => readLane M i x ns β p
  | β, .name n, _ => ((β.lookup n).map Val.sym).getD .unk
  | _, .param p, _ => M.param p
  | β, .add a b, i => arith (fun x y => some (x + y)) (eval M β a i) (eval M β b i)
  | β, .mul a b, i => arith (fun x y => some (x * y)) (eval M β a i) (eval M β b i)
  | β, .div a b, i => arith (fun x y => if y = 0 then none else some (x / y)) (eval M β a i) (eval M β b i)
  | β, .eq a b, i => (eqV (eval M β a i) (eval M β b i)).val
  | β, .lt a b, i => (ltV M.ord (eval M β a i) (eval M β b i)).val
  | β, .not a, i => (Kl.not (eval M β a i).asB).val
  | β, .and a b, i => (Kl.and (eval M β a i).asB (eval M β b i).asB).val
  | β, .ite c a b, i =>
      match (eval M β c i).asB with
      | none => .unk
      | some true => eval M β a i
      | some false => eval M β b i
  | β, .member n e p, i => match β.lookup n with
      | none => .unk
      | some j => .bool ((M.known e).contains j && (if p then M.aliveNext i j else M.alive i j))
  | β, .some n e body, i => (Kl.orList ((candidates M e β i).map fun j => (eval M ((n, e, j) :: β) body i).asB)).val
  | β, .count n e body, i =>
      let rs := (candidates M e β i).map fun j => (eval M ((n, e, j) :: β) body i).asB
      if rs.any (· = none) then .unk else .num ((rs.filter (· = some true)).length)
  | β, .prev a, i => match i with | 0 => .unk | j + 1 => eval M β a j
  | β, .heldFor a, i =>
      match (eval M β a i).asB with
      | none => .unk
      | some false => .num 0
      | some true =>
          match M.time i with
          | none => .unk
          | some ti =>
              match back (fun j => (eval M β a j).asB) M.time ti i with
              | none => .unk
              | some s => .num (ti - s)
  | β, .heldGe a d, i =>
      match eval M β d i with
      | .num dv => heldGeV (fun j => (eval M β a j).asB) M.time dv i
      | _ => .unk
  | _, .since ev, i => (M.since ev i).elim .unk .num
  | _, .text w, i => (M.text i w).asB.val

end Hazardfox
