import Hazardfox.Derived

/-!
# Operations

Mirrors `src/model/operation/{precondition,postcondition}.ts`. A postcondition is a list of rows, a
TLA+-style action over the old state (`x`) and the new one (`x'`); an occurrence is a pair of states
the rows relate, with a frame condition on the instances the parameters name.
-/
namespace Hazardfox

/-- Surface rows of a postcondition. `assign`, `choice` and `forAll` rows *define* new values; a
`constraint` row is only checked. -/
inductive Row where
  | assign (x : Nat) (ns : List Name) (e : Expr)          -- x' = e
  | choice (x : Nat) (ns : List Name) (set : List Expr)   -- x' in {…}
  | forAll (n : Name) (e : Nat) (r : Row)                  -- all n in E: r
  | constraint (e : Expr)

/-- A row as a formula over the two states. `UNCHANGED x` is `assign x ns (var x ns false)`. -/
def Row.toExpr : Row → Expr
  | .assign x ns e => Expr.eq (Expr.var x ns true) e
  | .choice x ns set => Expr.inSet (Expr.var x ns true) set
  | .forAll n e r => Expr.all n e r.toExpr
  | .constraint e => e

/-- The lanes a row defines at step `i` (instance names of the quantifiers resolved; like `Expr.all`, a quantified
row skips the instances bound to other names, e.g. the operation's parameters). -/
def Row.defines (M : Model) (i : Nat) : Bindings → Row → List (Nat × List Inst)
  | β, .assign x ns _ => [(x, ns.map fun n => if n == "" then "" else (β.lookup n).getD "")]
  | β, .choice x ns _ => [(x, ns.map fun n => if n == "" then "" else (β.lookup n).getD "")]
  | β, .forAll n e r => (candidates M e β i).flatMap fun j => r.defines M i ((n, e, j) :: β)
  | _, .constraint _ => []

structure Op where
  pre : Option Expr
  post : List Row

variable (M : Model) (β : Bindings) (i : Nat)

/-- The operation can occur at step `i` with parameters bound by `β`, leading to the state `M.next`.
Frame: with at least one row, every lane no row defines keeps its value (as in TLA+); without rows the
operation is unspecified and may change anything. -/
def Occurs (o : Op) : Prop :=
  -- possible: the precondition holds in the old state
  (match o.pre with | none => True | some p => eval M β p i = .bool true) ∧
  -- no row is false in (old, new)
  (∀ r ∈ o.post, eval M β r.toExpr i ≠ .bool false) ∧
  -- frame
  (o.post ≠ [] → ∀ x ns, (x, ns) ∉ o.post.flatMap (·.defines M i β) →
      M.next i ⟨x, ns⟩ = M.state i ⟨x, ns⟩)

/-- A step in which several operations occur together (each with its bindings): each is possible and
none of its rows is false, and, unless one of them has no rows, a lane that none of them defines keeps its
value. The frame belongs to the step, not to each operation. -/
def StepOccurs (os : List (Op × Bindings)) : Prop :=
  (∀ ob ∈ os, (match ob.1.pre with | none => True | some p => eval M ob.2 p i = .bool true) ∧
      ∀ r ∈ ob.1.post, eval M ob.2 r.toExpr i ≠ .bool false) ∧
  ((∀ ob ∈ os, ob.1.post ≠ []) → ∀ x ns, (x, ns) ∉ os.flatMap (fun ob => ob.1.post.flatMap (·.defines M i ob.2)) →
      M.next i ⟨x, ns⟩ = M.state i ⟨x, ns⟩)

/-- A step with one occurrence is that occurrence. -/
theorem stepOccurs_single (o : Op) : StepOccurs M i [(o, β)] ↔ Occurs M β i o := by
  simp [StepOccurs, Occurs, and_assoc]

/-- Existence for an occurrence (created entities): the `new` parameters, the other instance parameters of
created entities, and the instances `delete` rows remove. -/
structure Life where
  news : List Name
  olds : List Name
  dels : List Name

/-- The existence part of an occurrence: the other parameters exist before, a new instance does not exist
before and does after, a deleted one does not exist after, and no other instance comes or goes (the frame for
existence). -/
def Lives (L : Life) : Prop :=
  (∀ n ∈ L.olds, ∀ j, β.lookup n = some j → M.alive i j = true) ∧
  (∀ n ∈ L.news, ∀ j, β.lookup n = some j → M.alive i j = false ∧ M.aliveNext i j = true) ∧
  (∀ n ∈ L.dels, ∀ j, β.lookup n = some j → M.aliveNext i j = false) ∧
  (∀ j, (∀ n ∈ L.news ++ L.dels, β.lookup n ≠ some j) → M.aliveNext i j = M.alive i j)

/-- An occurrence of an operation with parameters of created entities. -/
def OccursL (o : Op) (L : Life) : Prop := Occurs M β i o ∧ Lives M β i L

/-- **A new instance is fresh**: before the occurrence `n in E` is false, after it true (for an instance of `E`). -/
theorem new_fresh (o : Op) (L : Life) (h : OccursL M β i o L) (n : Name) (hn : n ∈ L.news) (j : Inst)
    (hj : β.lookup n = some j) (e : Nat) (he : j ∈ M.known e) :
    eval M β (.member n e false) i = .bool false ∧ eval M β (.member n e true) i = .bool true := by
  obtain ⟨h0, h1⟩ := h.2.2.1 n hn j hj
  simp [eval, hj, h0, h1, he]

/-- **Instances that are not there have no links**: a relationship read on an instance that does not exist is false. -/
theorem absent_no_link (x : Nat) (n : Name) (j : Inst) (hn : n ≠ "") (hj : β.lookup n = some j) (hj0 : j ≠ "")
    (ha : M.alive i j = false) (hr : M.isRel x = true) :
    eval M β (.var x [n] false) i = .bool false := by
  simp only [eval, readLane, hj, Option.getD, List.map, beq_iff_eq, hn, if_false]
  simp [hj0, ha, hr]

/-- **Permanent entities keep the plain reading**: where every instance exists, quantifiers range over all the
trace's instances. -/
theorem permanent_candidates (e : Nat) (h : ∀ j, M.alive i j = true) : candidates M e β i = M.known e := by
  unfold candidates; simp [h]

/-- A defining row `x' = e` that holds fixes the new value to the value of `e`, which is known.
(`UNCHANGED x` is the row `assign x ns (var x ns false)`, whose formula is `Expr.unchanged x ns`.) -/
theorem row_val (M : Model) (β : Bindings) (i x : Nat) (e : Expr)
    (h : eval M β (Row.assign x [] e).toExpr i = .bool true) :
    M.next i ⟨x, []⟩ = eval M β e i ∧ eval M β e i ≠ .unk := by
  have h' : (eqV (readLane M i x [] β true) (eval M β e i)).val = .bool true := h
  have hr : readLane M i x [] β true = M.next i ⟨x, []⟩ := by simp [readLane]
  rw [hr] at h'
  revert h'
  generalize M.next i ⟨x, []⟩ = a
  generalize eval M β e i = b
  cases a <;> cases b <;> simp [eqV, Kl.val]

end Hazardfox

namespace Hazardfox

/-! ## Lifetime of a relationship

`Relationship.lifetime` declares how the relationship's predicate may change over time; it is not
asserted as a law, it is *checked* against what the operations' rows can do (`validation/operations.ts`
with `operation/effects.ts`). -/

inductive Lifetime where
  | undecided | comesAndGoes | staysOnceMade | fixed

def made (a b : Val) : Prop := a = .bool false ∧ b = .bool true
def broken (a b : Val) : Prop := a = .bool true ∧ b = .bool false

/-- One step of a predicate lane (old value, new value) is allowed by the declared lifetime. -/
def Lifetime.allows : Lifetime → Val → Val → Prop
  | .undecided, _, _ => True
  | .comesAndGoes, _, _ => True
  | .staysOnceMade, a, b => ¬ broken a b
  | .fixed, a, b => ¬ made a b ∧ ¬ broken a b

/-- What a row can do to a Boolean variable, read off its right-hand side: `make` sets it true, `brk`
sets it false, `either` is anything else (an expression, a parameter, another lane's value): it may do both. -/
inductive Effect where
  | make | brk | either
  deriving DecidableEq

/-- The literal values a right-hand side for variable `x` can take, through conditionals (`case` is a
chain of them). The same lane's old value (`UNCHANGED x`) changes nothing and contributes no effect; a copy of
another lane, even of the same variable at another instance, may change it. -/
def leaves (x : Nat) : Expr → List Effect
  | .const (.bool true) => [.make]
  | .const (.bool false) => [.brk]
  | .ite _ a b => leaves x a ++ leaves x b
  | .var y [] false => if y = x then [] else [.either]
  | _ => [.either]

/-- With only `make` leaves the value is true, unknown, or (a copy) the variable's old value. -/
theorem eval_make_or_same (M : Model) (β : Bindings) (i x : Nat) (e : Expr)
    (h : ∀ f ∈ leaves x e, f = Effect.make) :
    eval M β e i = .bool true ∨ eval M β e i = .unk ∨ eval M β e i = M.state i ⟨x, []⟩ := by
  induction e generalizing β with
  | const v => cases v with
    | bool b => cases b <;> simp_all [leaves, eval]
    | _ => simp_all [leaves, eval]
  | var y ns p =>
    cases ns with
    | nil =>
      cases p with
      | true => simp [leaves] at h
      | false =>
        by_cases hy : y = x
        · subst hy; right; right; simp [eval, readLane]
        · simp [leaves, hy] at h
    | cons n ns => simp [leaves] at h
  | ite c a b _ iha ihb =>
    simp only [leaves, List.mem_append] at h
    have ha := iha β (fun f hf => h f (Or.inl hf))
    have hb := ihb β (fun f hf => h f (Or.inr hf))
    simp only [eval]
    cases (eval M β c i).asB with
    | none => simp
    | some b => cases b <;> simp [ha, hb]
  | _ => simp [leaves] at h

/-- A row `x' = e` whose literal values are all `true` or the variable's own old value never ends the
relationship: if the row holds, the new value is not an ended one (`broken` needs old `true`, new `false`). -/
theorem make_only_not_broken (M : Model) (β : Bindings) (i x : Nat) (e : Expr)
    (h : ∀ f ∈ leaves x e, f = Effect.make)
    (hrow : eval M β (Row.assign x [] e).toExpr i = .bool true) :
    ¬ broken (M.state i ⟨x, []⟩) (M.next i ⟨x, []⟩) := by
  rcases eval_make_or_same M β i x e h with he | he | he
  · have := (row_val M β i x e hrow).1.trans he
    simp [broken, this]
  · simp [Row.toExpr, eval, he, eqV, Kl.val] at hrow
    cases hv : readLane M i x [] β true <;> simp_all [eqV, Kl.val]
  · by_cases hu : M.state i ⟨x, []⟩ = .unk
    · simp [Row.toExpr, eval, he, hu, eqV, Kl.val] at hrow
      cases hv : readLane M i x [] β true <;> simp_all [eqV, Kl.val]
    · have := (row_val M β i x e hrow).1.trans he
      simp [broken, this]
      intro h1 h2
      simp_all

/-- The one-click operations that make / end a relationship have exactly the row shapes the lifetime check classifies. -/
example (x : Nat) : leaves x (Expr.const (.bool true)) = [.make] := rfl
example (x : Nat) : leaves x (Expr.const (.bool false)) = [.brk] := rfl

end Hazardfox
