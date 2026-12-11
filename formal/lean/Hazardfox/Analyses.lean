import Hazardfox.Commute

/-!
# Soundness and uniqueness results for the analyses

* `rows_unique`: a postcondition of defining rows in dependency order determines the new state.
* `impossible_sound`: the `uca-impossible` check.
* `reach_mono_laws`: adding laws can only hide hazards (the review rule "a too-strong law hides findings").
-/
namespace Hazardfox

/-! ## A postcondition determines the new state -/

/-- Rows `x' = e` given in dependency order: each right-hand side is flat, and reads new values only of
variables defined by earlier rows (`done`). -/
def Ordered : List Nat → List (Nat × Expr) → Prop
  | _, [] => True
  | done, (x, e) :: rest => e.flat = true ∧ (∀ y ∈ e.rd true, y ∈ done) ∧ Ordered (x :: done) rest

/-- **Unique solution.** Two new states that satisfy the same ordered defining rows, over the same old state,
agree on every defined variable. (This is why `applyPost` can compute the new state row by row.) -/
theorem rows_unique {M M' : Model} (hlane : M.state = M'.state)
    (hr : M.known = M'.known ∧ M.isA = M'.isA ∧ M.param = M'.param ∧ M.text = M'.text ∧ M.ord = M'.ord ∧
      M.alive = M'.alive ∧ M.aliveNext = M'.aliveNext)
    (β : Bindings) (i : Nat) :
    ∀ (rows : List (Nat × Expr)) (done : List Nat), Ordered done rows →
      (∀ y ∈ done, M.next i ⟨y, []⟩ = M'.next i ⟨y, []⟩) →
      (∀ r ∈ rows, eval M β (Row.assign r.1 [] r.2).toExpr i = .bool true) →
      (∀ r ∈ rows, eval M' β (Row.assign r.1 [] r.2).toExpr i = .bool true) →
      ∀ y ∈ done ++ rows.map (·.1), M.next i ⟨y, []⟩ = M'.next i ⟨y, []⟩ := by
  intro rows
  induction rows with
  | nil => intro done _ hd _ _ y hy; simpa using hd y (by simpa using hy)
  | cons r rows ih =>
    intro done hord hd h1 h2
    obtain ⟨x, e⟩ := r
    obtain ⟨hf, hdep, hrest⟩ := hord
    have e1 := row_val M β i x e (h1 (x, e) (by simp))
    have e2 := row_val M' β i x e (h2 (x, e) (by simp))
    have hev : eval M β e i = eval M' β e i :=
      eval_congr e hf i (fun y h => by rw [hlane]) (fun y h => hd y (hdep y h)) hr β
    have hx : M.next i ⟨x, []⟩ = M'.next i ⟨x, []⟩ := by rw [e1.1, e2.1, hev]
    have := ih (x :: done) hrest (by
        intro y hy; rcases List.mem_cons.1 hy with rfl | hy
        · exact hx
        · exact hd y hy) (fun r hr => h1 r (by simp [hr])) (fun r hr => h2 r (by simp [hr]))
    intro y hy
    apply this
    simp only [List.mem_append, List.mem_map, List.mem_cons] at hy ⊢
    rcases hy with hy | ⟨r, hr', rfl⟩
    · exact Or.inl (Or.inr hy)
    · rcases hr' with rfl | hr'
      · exact Or.inl (Or.inl rfl)
      · exact Or.inr ⟨r, hr', rfl⟩

/-! ## `uca-impossible` -/

/-- `a` is a conjunct of `e`: the certain conjuncts the check collects. -/
inductive Conj : Expr → Expr → Prop
  | refl (e) : Conj e e
  | left {l r a} : Conj l a → Conj (.and l r) a
  | right {l r a} : Conj r a → Conj (.and l r) a

theorem and_true_both {M : Model} {β : Bindings} {i : Nat} {l r : Expr}
    (h : eval M β (.and l r) i = .bool true) : eval M β l i = .bool true ∧ eval M β r i = .bool true := by
  simp only [eval] at h
  have key : ∀ v : Val, v.asB = some true → v = .bool true := by
    intro v hv; cases v <;> simp_all [Val.asB]
  generalize (eval M β l i) = a at *
  generalize (eval M β r i) = b at *
  rcases a with _ | ⟨_ | _⟩ | _ | _ <;> rcases b with _ | ⟨_ | _⟩ | _ | _ <;> simp_all [Val.asB, Kl.and, Kl.val]

theorem Conj.holds {M : Model} {β : Bindings} {i : Nat} {e a : Expr} (h : Conj e a)
    (he : eval M β e i = .bool true) : eval M β a i = .bool true := by
  induction h with
  | refl => exact he
  | left _ ih => exact ih (and_true_both he).1
  | right _ ih => exact ih (and_true_both he).2

/-- **Soundness of `uca-impossible`.** If a conjunct of the context requires a variable to be `c` and a
conjunct of the precondition requires it to be a different known value `d`, no state satisfies both: the
UCA provides an action whose operation cannot occur. (Incomplete by design: only certain conjuncts of
single-valued variables are collected, and no solver is called.) -/
theorem impossible_sound (M : Model) (β : Bindings) (i x : Nat) (ctx pre : Expr) (c d : Val)
    (hc : Conj ctx (.eq (.var x [] false) (.const c))) (hd : Conj pre (.eq (.var x [] false) (.const d)))
    (hcd : c ≠ d) (hc0 : c ≠ .unk) (hd0 : d ≠ .unk) :
    ¬ (eval M β ctx i = .bool true ∧ eval M β pre i = .bool true) := by
  rintro ⟨h1, h2⟩
  have a1 := hc.holds h1
  have a2 := hd.holds h2
  simp only [eval, readLane, List.map_nil, List.any_nil, Bool.and_false, and_false, if_false] at a1 a2
  revert a1 a2
  generalize M.state i ⟨x, []⟩ = v
  cases v <;> cases c <;> cases d <;> simp_all [eqV, Kl.val]

/-! ## Laws can only hide findings

`Reach` is the set of states reachable from the initial ones by operation steps, every state satisfying the
laws. Without laws every reachable state of the lawful system is still reachable. -/

section
variable (init : State → Prop) (step : State → State → Prop)

inductive Reach (law : State → Prop) : State → Prop
  | start {s} : init s → law s → Reach law s
  | next {s s'} : Reach law s → step s s' → law s' → Reach law s'

/-- More laws, fewer reachable states: a law that is too strong makes findings disappear, it never creates them. -/
theorem reach_anti {l1 l2 : State → Prop} (h12 : ∀ s, l2 s → l1 s) {s : State} (h : Reach init step l2 s) :
    Reach init step l1 s := by
  induction h with
  | start hi hl => exact .start hi (h12 _ hl)
  | next _ hs hl ih => exact .next ih hs (h12 _ hl)

/-- In particular, a hazard reachable with laws is reachable without them. -/
theorem reach_mono_laws {law : State → Prop} {s : State} (h : Reach init step law s) :
    Reach init step (fun _ => True) s := reach_anti init step (fun _ _ => trivial) h
end

/-! ## Step laws and expected properties

A step law (a law with `prev`) relates two consecutive states; it is assumed of every step. A state law is the step law
that ignores the old state. An expected property is checked, never assumed: the solver shows that every operation keeps
it (`property-preserved`), and then it holds in every reachable state. -/

section
variable (init : State → Prop) (step : State → State → Prop)

inductive ReachS (law : State → Prop) (slaw : State → State → Prop) : State → Prop
  | start {s} : init s → law s → ReachS law slaw s
  | next {s s'} : ReachS law slaw s → step s s' → law s' → slaw s s' → ReachS law slaw s'

/-- Step laws, like state laws, can only hide findings. -/
theorem reachS_anti {l1 l2 : State → Prop} {t1 t2 : State → State → Prop} (h12 : ∀ s, l2 s → l1 s)
    (t12 : ∀ s s', t2 s s' → t1 s s') {s : State} (h : ReachS init step l2 t2 s) : ReachS init step l1 t1 s := by
  induction h with
  | start hi hl => exact .start hi (h12 _ hl)
  | next _ hs hl ht ih => exact .next ih hs (h12 _ hl) (t12 _ _ ht)

/-- Without step laws, reachability is the one of state laws. -/
theorem reachS_state {law : State → Prop} {s : State} : ReachS init step law (fun _ _ => True) s ↔ Reach init step law s := by
  constructor
  · intro h; induction h with
    | start hi hl => exact .start hi hl
    | next _ hs hl _ ih => exact .next ih hs hl
  · intro h; induction h with
    | start hi hl => exact .start hi hl
    | next _ hs hl ih => exact .next ih hs hl trivial

/-- Fewer steps, fewer reachable states. A control algorithm only lets a command's operation occur where the
algorithm holds, so it restricts the step relation: what the search finds with it is reachable without it. -/
theorem reachS_step_anti {step2 : State → State → Prop} (h21 : ∀ s s', step2 s s' → step s s')
    {law : State → Prop} {slaw : State → State → Prop} {s : State} (h : ReachS init step2 law slaw s) :
    ReachS init step law slaw s := by
  induction h with
  | start hi hl => exact .start hi hl
  | next _ hs hl ht ih => exact .next ih (h21 _ _ hs) hl ht

/-- An expected state property that holds initially and that every lawful step keeps holds in every reachable state. -/
theorem property_inductive {law : State → Prop} {slaw : State → State → Prop} {q : State → Prop}
    (hi : ∀ s, init s → law s → q s) (hs : ∀ s s', q s → law s → step s s' → law s' → slaw s s' → q s')
    {s : State} (h : ReachS init step law slaw s) : q s := by
  have hl : ∀ {s}, ReachS init step law slaw s → law s := by
    intro s h; cases h with
    | start _ hl => exact hl
    | next _ _ hl _ => exact hl
  induction h with
  | start h0 hl0 => exact hi _ h0 hl0
  | next hr hst hl' ht ih => exact hs _ _ ih (hl hr) hst hl' ht
end

end Hazardfox
