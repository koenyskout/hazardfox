import Hazardfox.Derived

/-!
# Monotonicity: unknown is never a violation

Refining a model (an unknown value becomes known) never changes a condition that already had a value:
if it was true or false it stays so. This is the formal content of "an unknown condition is never reported
as a violation", and of the claim that a finding on partial information survives completing it.

It holds for a *fixed* set of instances and for expressions that read lanes directly. The two exceptions
(`universe_not_monotone`, `fallback_not_monotone`) are the implementation's conventions about instances.
-/
namespace Hazardfox

/-- Information order on values: `a ⊑ b` when `a` is unknown or equal to `b`. -/
def Val.le (a b : Val) : Prop := a = .unk ∨ a = b
infix:50 " ⊑ " => Val.le
/-- The same order on three-valued truth (`none` is unknown). -/
def Kl.le (a b : Kl) : Prop := a = none ∨ a = b

/-- `M'` knows at least what `M` knows, about the same instances. -/
structure Refines (M M' : Model) : Prop where
  state : ∀ i l, M.state i l ⊑ M'.state i l
  next : ∀ i l, M.next i l ⊑ M'.next i l
  time : ∀ i, M.time i = none ∨ M.time i = M'.time i
  since : ∀ ev i, M.since ev i = none ∨ M.since ev i = M'.since ev i
  known : M.known = M'.known
  rel : M.rel = M'.rel
  param : ∀ p, M.param p ⊑ M'.param p
  text : ∀ i w, M.text i w ⊑ M'.text i w
  ord : M.ord = M'.ord

/-- Expressions whose variables are read on their own lane (no instance names, so no aggregate fallback) and that
do not use `heldFor` (whose runs end at an unknown step, see `heldFor_not_monotone`). -/
def Expr.plain : Expr → Bool
  | .var _ ns _ => ns.all (· == "")
  | .add a b | .sub a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b => a.plain && b.plain
  | .not a | .prev a => a.plain
  | .heldFor _ => false
  | .ite c a b => c.plain && a.plain && b.plain
  | .some _ _ b | .count _ _ b => b.plain
  | _ => true

/-- A list of instance names that are all `""` (the aggregate lane) has no real name: `readLane` has no fallback. -/
theorem any_noNames {ns : List Name} (h : ns.all (· == "") = true) : ns.any (· != "") = false := by
  rw [Bool.eq_false_iff]; intro h'
  obtain ⟨a, ha, hne⟩ := List.any_eq_true.1 h'
  have := List.all_eq_true.1 h a ha
  simp_all

theorem Kl.and_mono {a a' b b' : Kl} (ha : Kl.le a a') (hb : Kl.le b b') : Kl.le (Kl.and a b) (Kl.and a' b') := by
  unfold Kl.le at *
  rcases a with _ | a <;> rcases a' with _ | a' <;> rcases b with _ | b <;> rcases b' with _ | b' <;>
    (try cases a) <;> (try cases a') <;> (try cases b) <;> (try cases b') <;> simp_all [Kl.and]

theorem Kl.not_mono {a a' : Kl} (ha : Kl.le a a') : Kl.le (Kl.not a) (Kl.not a') := by
  unfold Kl.le at *
  rcases a with _ | a <;> rcases a' with _ | a' <;> simp_all [Kl.not]

theorem Kl.or_mono {a a' b b' : Kl} (ha : Kl.le a a') (hb : Kl.le b b') : Kl.le (Kl.or a b) (Kl.or a' b') := by
  unfold Kl.le at *
  rcases a with _ | a <;> rcases a' with _ | a' <;> rcases b with _ | b <;> rcases b' with _ | b' <;>
    (try cases a) <;> (try cases a') <;> (try cases b) <;> (try cases b') <;> simp_all [Kl.or]

theorem Kl.orList_mono {α} (js : List α) (f g : α → Kl) (h : ∀ j, Kl.le (f j) (g j)) :
    Kl.le (Kl.orList (js.map f)) (Kl.orList (js.map g)) := by
  induction js with
  | nil => simp [Kl.orList, Kl.le]
  | cons j js ih => exact Kl.or_mono (h j) ih

theorem asB_mono {a b : Val} (h : a ⊑ b) : Kl.le a.asB b.asB := by
  rcases h with rfl | rfl <;> simp [Val.asB, Kl.le]

theorem val_mono {a b : Kl} (h : Kl.le a b) : Kl.val a ⊑ Kl.val b := by
  rcases h with rfl | rfl <;> simp [Kl.val, Val.le]

theorem eqV_mono {a a' b b' : Val} (ha : a ⊑ a') (hb : b ⊑ b') : Kl.le (eqV a b) (eqV a' b') := by
  rcases ha with rfl | rfl
  · simp [eqV, Kl.le]
  rcases hb with rfl | rfl
  · cases a <;> simp [eqV, Kl.le]
  · exact Or.inr rfl

theorem ltV_mono {o : String → String → Bool} {a a' b b' : Val} (ha : a ⊑ a') (hb : b ⊑ b') :
    Kl.le (ltV o a b) (ltV o a' b') := by
  rcases ha with rfl | rfl
  · simp [ltV, Kl.le]
  rcases hb with rfl | rfl
  · cases a <;> simp [ltV, Kl.le]
  · exact Or.inr rfl

theorem arith_mono (f : Rat → Rat → Option Rat) {a a' b b' : Val} (ha : a ⊑ a') (hb : b ⊑ b') :
    arith f a b ⊑ arith f a' b' := by
  rcases ha with rfl | rfl
  · simp [arith, Val.le]
  rcases hb with rfl | rfl
  · cases a <;> simp [arith, Val.le]
  · exact Or.inr rfl

/-- The value of `count`: unknown without instances or with an unknown body, else the number of true bodies. -/
def countV (js : List Inst) (f : Inst → Kl) : Val :=
  if js.isEmpty ∨ (js.map f).any (· = none) then .unk else .num (((js.map f).filter (· = some true)).length : Nat)

theorem countV_mono (js : List Inst) (f g : Inst → Kl) (h : ∀ j, Kl.le (f j) (g j)) : countV js f ⊑ countV js g := by
  by_cases hk : js.isEmpty ∨ (js.map f).any (· = none)
  · left; unfold countV; rw [if_pos hk]
  · right
    have hall : ∀ j ∈ js, g j = f j := by
      intro j hj
      rcases h j with h1 | h1
      · exfalso; apply hk; right; simp only [List.any_eq_true, List.mem_map]
        exact ⟨f j, ⟨j, hj, rfl⟩, by simp [h1]⟩
      · exact h1.symm
    have hm : js.map g = js.map f := List.map_congr_left hall
    simp only [countV, hm]

/-- **Monotonicity.** Refining the model refines every value: a known value stays, an unknown may become known. -/
theorem eval_mono {M M' : Model} (R : Refines M M') (e : Expr) (hp : e.plain = true) :
    ∀ (β : Bindings) (i : Nat), eval M β e i ⊑ eval M' β e i := by
  induction e with
  | const v => intro β i; exact Or.inr rfl
  | var x ns p =>
    intro β i
    have hany := any_noNames (show ns.all (· == "") = true from hp)
    simp only [eval, readLane, hany, Bool.and_false, and_false, if_false]
    cases p
    · simpa using R.state i ⟨x, _⟩
    · simpa using R.next i ⟨x, _⟩
  | name n => intro β i; exact Or.inr rfl
  | param p => intro β i; simpa [eval] using R.param p
  | add a b iha ihb | sub a b iha ihb | mul a b iha ihb | div a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    exact arith_mono _ (iha hp.1 β i) (ihb hp.2 β i)
  | eq a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    exact val_mono (eqV_mono (iha hp.1 β i) (ihb hp.2 β i))
  | lt a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    simp only [eval]; rw [← R.ord]; exact val_mono (ltV_mono (iha hp.1 β i) (ihb hp.2 β i))
  | not a ih =>
    intro β i
    exact val_mono (Kl.not_mono (asB_mono (ih hp β i)))
  | and a b iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    exact val_mono (Kl.and_mono (asB_mono (iha hp.1 β i)) (asB_mono (ihb hp.2 β i)))
  | ite c a b ihc iha ihb =>
    intro β i; simp only [Expr.plain, Bool.and_eq_true] at hp
    have hc := asB_mono (ihc hp.1.1 β i)
    simp only [eval]
    rcases hc with hc | hc
    · rw [hc]; exact Or.inl rfl
    · rw [← hc]
      cases (eval M β c i).asB with
      | none => exact Or.inl rfl
      | some b => cases b
                  · exact ihb hp.2 β i
                  · exact iha hp.1.2 β i
  | some n e body ih =>
    intro β i
    have : candidates M i e β = candidates M' i e β := by unfold candidates; rw [R.known, R.rel]
    simp only [eval, this]
    cases candidates M' i e β with
    | none => exact Or.inl rfl
    | some js =>
      exact val_mono (Kl.orList_mono js _ _ fun j => asB_mono (ih hp _ i))
  | count n e body ih =>
    intro β i
    have : eval M β (.count n e body) i = countV ((M.known i e).filter (· ∉ (β.filter fun b => M.rel e b.2.1).map (·.2.2)))
        (fun j => (eval M ((n, e, j) :: β) body i).asB) := rfl
    have h' : eval M' β (.count n e body) i = countV ((M.known i e).filter (· ∉ (β.filter fun b => M.rel e b.2.1).map (·.2.2)))
        (fun j => (eval M' ((n, e, j) :: β) body i).asB) := by
      show eval M' β (.count n e body) i = _
      simp only [eval, R.known, R.rel, countV]
    rw [this, h']
    exact countV_mono _ _ _ fun j => asB_mono (ih hp _ i)
  | prev a ih =>
    intro β i
    cases i with
    | zero => exact Or.inl rfl
    | succ j => exact ih hp β j
  | heldFor a ih => simp [Expr.plain] at hp
  | since ev =>
    intro β i
    simp only [eval]
    rcases R.since ev i with h | h <;> rw [h] <;> simp [Val.le]
  | text w =>
    intro β i
    exact val_mono (asB_mono (R.text i w))
  | hole => intro β i; exact Or.inr rfl

/-! ### Where it is not monotone

Three behaviours of the implementation are *not* monotone. They are conventions, not accidents; the
counterexamples make the assumption explicit. -/

/-- A model that knows nothing (a base for the examples). -/
def blank : Model :=
  { state := fun _ _ => .unk, next := fun _ _ => .unk, lanes := [], ends := fun _ => [], decl := [],
    time := fun _ => none, since := fun _ _ => none, rel := fun _ _ => false,
    param := fun _ => .unk, text := fun _ _ => .unk, ord := fun _ _ => false }

/-- Learning a new instance can change `all` from true to false: quantifiers range over the *known* instances,
and a state that gives a value to a lane naming a new instance makes it known. Monotonicity therefore fixes
the known instances (`Refines.known`). -/
theorem universe_not_monotone :
    let φ := Expr.all "n" 1 (Expr.eq (Expr.var 0 ["n"] false) (Expr.const (.bool true)))
    let M : Model := { blank with lanes := [⟨0, ["a"]⟩, ⟨0, ["b"]⟩], ends := fun _ => [1], rel := fun _ _ => true,
                                  state := fun _ l => if l.ns = ["a"] then .bool true else .unk }
    let M' : Model := { M with state := fun _ l => if l.ns = ["a"] then .bool true else .bool false }
    M.known 0 1 = ["a"] ∧ M'.known 0 1 = ["a", "b"] ∧
    eval M [] φ 0 = .bool true ∧ eval M' [] φ 0 = .bool false := by decide

/-- A named lane without a value falls back to the aggregate lane, so giving it a value can change the answer:
`Expr.plain` excludes instance names. (The refinement only makes the named lane known.) -/
theorem fallback_not_monotone :
    let φ := Expr.var 0 ["n"] false
    let M : Model := { blank with state := fun _ l => if l.ns = [] then .bool true else .unk }
    let M' : Model := { M with state := fun _ l => if l.ns = [] then .bool true else .bool false }
    Refines M M' ∧ eval M [("n", 1, "a")] φ 0 = .bool true ∧ eval M' [("n", 1, "a")] φ 0 = .bool false := by
  intro φ M M'
  refine ⟨⟨?_, ?_, ?_, ?_, rfl, rfl, ?_, ?_, rfl⟩, by decide, by decide⟩
  · intro i l; by_cases h : l.ns = [] <;> simp [M, M', h, Val.le]
  · intro i l; simp [M, M', blank, Val.le]
  · intro i; simp [M, M', blank]
  · intro ev i; simp [M, M', blank]
  · intro p; simp [M, M', blank, Val.le]
  · intro i w; simp [M, M', blank, Val.le]

/-- `heldFor` stops at an earlier step whose truth is unknown, as if it were false; learning that step was true
lengthens the run. So `heldFor(φ) < 5 s` can be true on partial information and false on complete information
(whereas `heldFor(φ) ≥ 5 s`, once true, stays true). `heldFor` is excluded from `Expr.plain`. -/
theorem heldFor_not_monotone :
    let φ := Expr.heldFor (Expr.eq (Expr.var 0 [] false) (Expr.const (.bool true)))
    let M : Model := { blank with state := fun i _ => if i = 0 then .unk else .bool true,
                                  time := fun i => if i = 0 then some 0 else some 5 }
    let M' : Model := { M with state := fun _ _ => .bool true }
    Refines M M' ∧ eval M [] φ 1 = .num 0 ∧ eval M' [] φ 1 = .num 5 := by
  intro φ M M'
  have hR : Refines M M' := by
    refine ⟨?_, ?_, ?_, ?_, rfl, rfl, ?_, ?_, rfl⟩
    · intro i l; by_cases h : i = 0 <;> simp [M, M', h, Val.le]
    · intro i l; simp [M, M', blank, Val.le]
    · intro i; by_cases h : i = 0 <;> simp [M, M', h]
    · intro ev i; simp [M, M', blank]
    · intro p; simp [M, M', blank, Val.le]
    · intro i w; simp [M, M', blank, Val.le]
  refine ⟨hR, ?_, ?_⟩
  · simp [φ, M, eval, readLane, eqV, Val.asB, Kl.val, back, blank]
    grind
  · simp [φ, M, M', eval, readLane, eqV, Val.asB, Kl.val, back, blank]
    grind

/-- Consequence of `eval_mono`: a value found on partial information is the value on complete information. -/
theorem known_stays {M M' : Model} (R : Refines M M') (e : Expr) (hp : e.plain = true) (β : Bindings) (i : Nat)
    (b : Bool) (h : eval M β e i = .bool b) : eval M' β e i = .bool b := by
  rcases eval_mono R e hp β i with h1 | h1 <;> simp_all

end Hazardfox
