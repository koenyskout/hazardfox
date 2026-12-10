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

/-- `kleeneOr([!a, b])` in the implementation. -/
def imp : Kl → Kl → Kl
  | some false, _ => some true
  | _, some true => some true
  | some true, some false => some false
  | _, _ => none

/-- Unknown as soon as a side is unknown (not Kleene's weak equivalence). -/
def iff : Kl → Kl → Kl
  | some a, some b => some (a == b)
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

/-- A *lane*: a variable at particular instances (`Speed@t1`). `ns = []` is the aggregate lane, "the
instances in general"; a `""` entry leaves that end aggregate. -/
structure Lane where
  var : Nat
  ns : List Inst
  deriving DecidableEq

/-- A *state* gives a value to lanes; a lane without a value has the value `Val.unk`. -/
abbrev State := Lane → Val

/-- Everything an expression reads: step `i` of a trace, the state after an operation (`next`, for
`x'`), the declared and named instances, and the rest of the model. -/
structure Model where
  /-- the state at step `i` (values carried forward) -/
  state : Nat → State
  /-- the state an operation leads to from step `i`: postconditions only -/
  next : Nat → State
  /-- the lanes the trace carries -/
  lanes : List Lane
  /-- the entity at each end of variable `x`: lane `⟨x, ns⟩` names an instance of `ends x [k]` at `ns[k]` -/
  ends : Nat → List Nat
  /-- instances declared for an entity: `(entity, name)` -/
  decl : List (Nat × Inst)
  time : Nat → Option Rat
  /-- seconds since event `ev` last occurred, at step `i` -/
  since : Nat → Nat → Option Rat
  /-- two entities can stand for the same instance (one specialises the other) -/
  rel : Nat → Nat → Bool
  /-- the value of an operation or control-action parameter -/
  param : String → Val
  /-- a condition in words, as a boolean lane -/
  text : Nat → String → Val
  /-- the order of symbols and ordered enumerations -/
  ord : String → String → Bool

/-- The instances of entity `e` *known* at step `i`: those declared for an entity that can stand for
`e`, and those named in a lane that has a value in the state, at such an end. A state that names a new
instance therefore adds it; with none known the aggregate lane stands for them (`candidates`). -/
def Model.known (M : Model) (i e : Nat) : List Inst :=
  let declared := M.decl.filterMap fun (e', n) => if M.rel e e' && n != "" then some n else none
  let named := M.lanes.flatMap fun l =>
    if M.state i l = .unk then []
    else (l.ns.zip (M.ends l.var)).filterMap fun (n, e') => if M.rel e e' && n != "" then some n else none
  (declared ++ named).eraseDups

/-- The core syntax. -/
inductive Expr where
  | const (v : Val)
  | var (x : Nat) (ns : List Name) (primed : Bool)
  | name (n : Name)
  | param (p : String)
  | add (a b : Expr)
  | sub (a b : Expr)
  | mul (a b : Expr)
  | div (a b : Expr)
  | eq (a b : Expr)
  | lt (a b : Expr)
  | not (a : Expr)
  | and (a b : Expr)
  | ite (c a b : Expr)
  | some (n : Name) (e : Nat) (body : Expr)
  | count (n : Name) (e : Nat) (body : Expr)
  | prev (a : Expr)
  | heldFor (a : Expr)
  | since (ev : Nat)
  | text (w : String)
  | hole

def eqV : Val → Val → Kl
  | .unk, _ => none
  | _, .unk => none
  | a, b => some (a == b)

def ltV (ord : String → String → Bool) : Val → Val → Kl
  | .num a, .num b => some (decide (a < b))
  | .sym a, .sym b => some (ord a b)
  | _, _ => none

def arith (f : Rat → Rat → Option Rat) : Val → Val → Val
  | .num a, .num b => (f a b).elim .unk .num
  | _, _ => .unk

/-- The lane a variable reads: named ends take the bound instance, an unbound name is `""`;
a named lane without a value falls back to the aggregate lane. -/
def readLane (M : Model) (i x : Nat) (ns : List Name) (β : Bindings) (primed : Bool) : Val :=
  let get := fun ns => if primed then M.next i ⟨x, ns⟩ else M.state i ⟨x, ns⟩
  let v := get (ns.map fun n => if n == "" then "" else (β.lookup n).getD "")
  if v = .unk ∧ ns.any (· != "") then get [] else v

/-- The instances a quantifier ranges over: those known, minus the ones bound to a related entity
(different names stand for different instances); with none known the aggregate lane (`""`) stands
for them, unless a related name is bound (then unknown). -/
def candidates (M : Model) (i e : Nat) (β : Bindings) : Option (List Inst) :=
  let taken := (β.filter fun b => M.rel e b.2.1).map (·.2.2)
  let all := M.known i e
  if all.isEmpty then (if taken.isEmpty then some [""] else none) else some (all.filter (· ∉ taken))

/-- Time the condition has held, scanning back from step `j` (exclusive) while it keeps holding. -/
def back (ev : Nat → Kl) (t : Nat → Option Rat) (cur : Rat) : Nat → Option Rat
  | 0 => some cur
  | j + 1 => if ev j = some true then (match t j with | none => none | some tj => back ev t tj j) else some cur

/-- Value of an expression at step `i` under the bindings `β` (unknown = `Val.unk`). -/
def eval (M : Model) : Bindings → Expr → Nat → Val
  | _, .const v, _ => v
  | β, .var x ns p, i => readLane M i x ns β p
  | β, .name n, _ => ((β.lookup n).map Val.sym).getD .unk
  | _, .param p, _ => M.param p
  | β, .add a b, i => arith (fun x y => some (x + y)) (eval M β a i) (eval M β b i)
  | β, .sub a b, i => arith (fun x y => some (x - y)) (eval M β a i) (eval M β b i)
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
  | β, .some n e body, i =>
      match candidates M i e β with
      | none => .unk
      | some js => (Kl.orList (js.map fun j => (eval M ((n, e, j) :: β) body i).asB)).val
  | β, .count n e body, i =>
      let taken := (β.filter fun b => M.rel e b.2.1).map (·.2.2)
      let js := (M.known i e).filter (· ∉ taken)
      let rs := js.map fun j => (eval M ((n, e, j) :: β) body i).asB
      if js.isEmpty ∨ rs.any (· = none) then .unk else .num ((rs.filter (· = some true)).length)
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
  | _, .since ev, i => (M.since ev i).elim .unk .num
  | _, .text w, i => (M.text i w).asB.val
  | _, .hole, _ => .unk

end Hazardfox
