import Hazardfox.Derived

/-!
# Type soundness, and refinement rules

* `eval_ok`: a well-typed expression evaluates to a value of its type or to unknown, never to a value of
  another sort (strict units and enumeration membership are refinements of this, not modelled here).
* `chain_eq_iff`: a variable defined by rules (first match wins) equals a state exactly when some rule for
  that state holds and every earlier rule is false: the expansion `refineUca` substitutes into a UCA.
-/
namespace Hazardfox

inductive Ty where
  | bool | num | sym
  deriving DecidableEq

/-- A value fits a sort: unknown fits every sort. -/
def Val.ok : Ty → Val → Prop
  | _, .unk => True
  | .bool, .bool _ => True
  | .num, .num _ => True
  | .sym, .sym _ => True
  | _, _ => False

/-- Typing: `Γ` gives variable sorts, `Θ` parameter sorts. A hole (`Expr.hole`, the constant `?`) fits every sort. -/
inductive HasTy (Γ : Nat → Ty) (Θ : String → Ty) : Expr → Ty → Prop
  | const_bool (b) : HasTy Γ Θ (.const (.bool b)) .bool
  | const_num (q) : HasTy Γ Θ (.const (.num q)) .num
  | const_sym (s) : HasTy Γ Θ (.const (.sym s)) .sym
  | const_unk (t) : HasTy Γ Θ (.const .unk) t
  | var (x ns p) : HasTy Γ Θ (.var x ns p) (Γ x)
  | name (n) : HasTy Γ Θ (.name n) .sym
  | param (p) : HasTy Γ Θ (.param p) (Θ p)
  | add {a b} : HasTy Γ Θ a .num → HasTy Γ Θ b .num → HasTy Γ Θ (.add a b) .num
  | mul {a b} : HasTy Γ Θ a .num → HasTy Γ Θ b .num → HasTy Γ Θ (.mul a b) .num
  | div {a b} : HasTy Γ Θ a .num → HasTy Γ Θ b .num → HasTy Γ Θ (.div a b) .num
  | eq {a b t} : HasTy Γ Θ a t → HasTy Γ Θ b t → HasTy Γ Θ (.eq a b) .bool
  | lt_num {a b} : HasTy Γ Θ a .num → HasTy Γ Θ b .num → HasTy Γ Θ (.lt a b) .bool
  | lt_sym {a b} : HasTy Γ Θ a .sym → HasTy Γ Θ b .sym → HasTy Γ Θ (.lt a b) .bool
  | not {a} : HasTy Γ Θ a .bool → HasTy Γ Θ (.not a) .bool
  | and {a b} : HasTy Γ Θ a .bool → HasTy Γ Θ b .bool → HasTy Γ Θ (.and a b) .bool
  | ite {c a b t} : HasTy Γ Θ c .bool → HasTy Γ Θ a t → HasTy Γ Θ b t → HasTy Γ Θ (.ite c a b) t
  | some {n e b} : HasTy Γ Θ b .bool → HasTy Γ Θ (.some n e b) .bool
  | count {n e b} : HasTy Γ Θ b .bool → HasTy Γ Θ (.count n e b) .num
  | prev {a t} : HasTy Γ Θ a t → HasTy Γ Θ (.prev a) t
  | heldFor {a} : HasTy Γ Θ a .bool → HasTy Γ Θ (.heldFor a) .num
  | heldGe {a d} : HasTy Γ Θ a .bool → HasTy Γ Θ d .num → HasTy Γ Θ (.heldGe a d) .bool
  | since (ev) : HasTy Γ Θ (.since ev) .num
  | text (w) : HasTy Γ Θ (.text w) .bool
  | member (n e p) : HasTy Γ Θ (.member n e p) .bool

/-- A model fits the typing when its lanes, parameters and words hold values of their sorts. -/
structure Fits (Γ : Nat → Ty) (Θ : String → Ty) (M : Model) : Prop where
  lane : ∀ i x ns, (M.state i ⟨x, ns⟩).ok (Γ x)
  next : ∀ i x ns, (M.next i ⟨x, ns⟩).ok (Γ x)
  param : ∀ p, (M.param p).ok (Θ p)
  text : ∀ i w, ((M.text i w).asB.val).ok .bool
  /-- a relationship (false for an instance that does not exist) is a yes/no variable -/
  rel : ∀ x, M.isRel x = true → Γ x = .bool

theorem kl_ok (k : Kl) : (Kl.val k).ok .bool := by cases k <;> simp [Kl.val, Val.ok]

theorem arith_ok (f : Rat → Rat → Option Rat) (a b : Val) : (arith f a b).ok .num := by
  cases a <;> cases b <;> simp [arith, Val.ok] <;> (cases f _ _ <;> simp [Option.elim, Val.ok])

/-- **Type soundness.** -/
theorem eval_ok {Γ Θ} {M : Model} (hM : Fits Γ Θ M) {e : Expr} {t : Ty} (h : HasTy Γ Θ e t) :
    ∀ β i, (eval M β e i).ok t := by
  induction h with
  | const_bool b => intros; simp [eval, Val.ok]
  | const_num q => intros; simp [eval, Val.ok]
  | const_sym s => intros; simp [eval, Val.ok]
  | const_unk t => intros; simp [eval, Val.ok]
  | var x ns p =>
    intro β i
    cases p <;> simp only [eval, readLane, Bool.false_eq_true, if_false, if_true] <;> split
    · split
      · rw [hM.rel x ‹_›]; simp [Val.ok]
      · simp [Val.ok]
    · exact hM.lane i x _
    · split
      · rw [hM.rel x ‹_›]; simp [Val.ok]
      · simp [Val.ok]
    · exact hM.next i x _
  | member n e p =>
    intro β i; simp only [eval]
    cases (β.lookup n) <;> simp [Val.ok]
  | name n =>
    intro β i; simp only [eval]
    cases (β.lookup n) <;> simp [Val.ok]
  | param p => intros; exact hM.param p
  | add _ _ _ _ | mul _ _ _ _ | div _ _ _ _ => intros; simp only [eval]; exact arith_ok _ _ _
  | eq _ _ _ _ | lt_num _ _ _ _ | lt_sym _ _ _ _ | not _ _ | and _ _ _ _ => intros; simp only [eval]; exact kl_ok _
  | ite hc ha hb _ iha ihb =>
    intro β i; simp only [eval]
    cases (eval M β _ i).asB with
    | none => simp [Val.ok]
    | some b => cases b
                · exact ihb β i
                · exact iha β i
  | some _ _ => intros; simp only [eval]; exact kl_ok _
  | count _ _ => intros; simp only [eval]; split <;> simp [Val.ok]
  | prev _ ih =>
    intro β i; cases i with
    | zero => simp [eval, Val.ok]
    | succ j => exact ih β j
  | heldFor _ ih =>
    intro β i; simp only [eval]
    split
    · trivial
    · simp [Val.ok]
    · cases M.time i with
      | none => simp [Val.ok]
      | some ti =>
        simp only
        cases back (fun j => (eval M β _ j).asB) M.time ti i <;> simp [Val.ok]
  | heldGe _ _ _ _ =>
    intro β i; simp only [eval]
    split
    · unfold heldGeV; split
      · simp [Val.ok]
      · split
        · simp [Val.ok]
        · split
          · simp [Val.ok]
          · split
            · simp [Val.ok]
            · split <;> simp [Val.ok]
    · simp [Val.ok]
  | since ev => intros; simp only [eval]; cases M.since ev _ <;> simp [Val.ok]
  | text w => intros; exact hM.text _ w

/-! ## Refinement rules -/

/-- A refined variable's value: the first rule whose condition holds gives the state (`ite` chain). -/
def chain : List (Val × Expr) → Val → Expr
  | [], d => .const d
  | (s, w) :: rest, d => .ite w (.const s) (chain rest d)

/-- Some rule for `s` holds and every earlier rule is false (or all are false and the default is `s`). -/
def Expands (M : Model) (β : Bindings) (i : Nat) (s : Val) : List (Val × Expr) → Val → Prop
  | [], d => d = s
  | (t, w) :: rest, d => ((eval M β w i).asB = some true ∧ t = s) ∨ ((eval M β w i).asB = some false ∧ Expands M β i s rest d)

/-- The expansion `refineUca` substitutes for `v = s`: a disjunction over the rules for `s`, each with all
earlier rules negated. Equivalent to the variable's `ite`-chain definition (for a known `s`). -/
theorem chain_eq_iff (M : Model) (β : Bindings) (i : Nat) (s : Val) (hs : s ≠ .unk) :
    ∀ (rules : List (Val × Expr)) (d : Val), eval M β (chain rules d) i = s ↔ Expands M β i s rules d := by
  intro rules d
  induction rules with
  | nil => simp [chain, eval, Expands]
  | cons r rules ih =>
    obtain ⟨t, w⟩ := r
    simp only [chain, eval, Expands]
    cases hw : (eval M β w i).asB with
    | none => simp [hs.symm]
    | some b => cases b <;> simp [ih]

end Hazardfox
