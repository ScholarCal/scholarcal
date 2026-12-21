export const EQUATION_PALETTE_CATEGORY_IDS = [
  'basic',
  'greek',
  'operators',
  'relations',
  'arrows',
  'structures',
] as const

export type EquationPaletteCategoryId = (typeof EQUATION_PALETTE_CATEGORY_IDS)[number]

export type EquationPaletteItem = {
  id: string
  label: string
  latex: string
  previewLatex: string
  template?: boolean
}

export type EquationPaletteCategory = {
  id: EquationPaletteCategoryId
  label: string
  description: string
  items: readonly EquationPaletteItem[]
}

const item = (
  id: string,
  label: string,
  latex: string,
  previewLatex = latex,
  template = false,
): EquationPaletteItem => ({ id, label, latex, previewLatex, template })

/**
 * MathLive interprets `#?` as the next editable placeholder. Keeping the
 * insertion snippets separate from their previews lets the palette display a
 * useful example while still dropping the caret into an empty structure.
 */
export const EQUATION_PALETTE: readonly EquationPaletteCategory[] = [
  {
    id: 'basic',
    label: 'Basic',
    description: 'Common arithmetic and equation structures',
    items: [
      item('fraction', 'Fraction', '\\frac{#?}{#?}', '\\frac{a}{b}', true),
      item('exponent', 'Exponent', '^{#?}', 'x^n', true),
      item('subscript', 'Subscript', '_{#?}', 'x_n', true),
      item('square-root', 'Square root', '\\sqrt{#?}', '\\sqrt{x}', true),
      item('nth-root', 'Nth root', '\\sqrt[#?]{#?}', '\\sqrt[n]{x}', true),
      item('absolute-value', 'Absolute value', '\\left|#?\\right|', '\\left|x\\right|', true),
      item('parentheses', 'Parentheses', '\\left(#?\\right)', '\\left(x\\right)', true),
      item('brackets', 'Brackets', '\\left[#?\\right]', '\\left[x\\right]', true),
      item('braces', 'Braces', '\\left\\{#?\\right\\}', '\\left\\{x\\right\\}', true),
      item('binomial', 'Binomial coefficient', '\\binom{#?}{#?}', '\\binom{n}{k}', true),
      item('plus-minus', 'Plus or minus', '\\pm'),
      item('minus-plus', 'Minus or plus', '\\mp'),
      item('multiplication', 'Multiplication', '\\times'),
      item('center-dot', 'Center dot', '\\cdot'),
      item('division', 'Division', '\\div'),
      item('factorial', 'Factorial', '!'),
    ],
  },
  {
    id: 'greek',
    label: 'Greek',
    description: 'Lowercase and uppercase Greek letters',
    items: [
      item('alpha', 'Alpha', '\\alpha'),
      item('beta', 'Beta', '\\beta'),
      item('gamma', 'Gamma', '\\gamma'),
      item('delta', 'Delta', '\\delta'),
      item('epsilon', 'Epsilon', '\\epsilon'),
      item('varepsilon', 'Variant epsilon', '\\varepsilon'),
      item('zeta', 'Zeta', '\\zeta'),
      item('eta', 'Eta', '\\eta'),
      item('theta', 'Theta', '\\theta'),
      item('vartheta', 'Variant theta', '\\vartheta'),
      item('iota', 'Iota', '\\iota'),
      item('kappa', 'Kappa', '\\kappa'),
      item('lambda', 'Lambda', '\\lambda'),
      item('mu', 'Mu', '\\mu'),
      item('nu', 'Nu', '\\nu'),
      item('xi', 'Xi', '\\xi'),
      item('pi', 'Pi', '\\pi'),
      item('rho', 'Rho', '\\rho'),
      item('sigma', 'Sigma', '\\sigma'),
      item('tau', 'Tau', '\\tau'),
      item('phi', 'Phi', '\\phi'),
      item('varphi', 'Variant phi', '\\varphi'),
      item('chi', 'Chi', '\\chi'),
      item('psi', 'Psi', '\\psi'),
      item('omega', 'Omega', '\\omega'),
      item('capital-gamma', 'Capital gamma', '\\Gamma'),
      item('capital-delta', 'Capital delta', '\\Delta'),
      item('capital-theta', 'Capital theta', '\\Theta'),
      item('capital-lambda', 'Capital lambda', '\\Lambda'),
      item('capital-xi', 'Capital xi', '\\Xi'),
      item('capital-pi', 'Capital pi', '\\Pi'),
      item('capital-sigma', 'Capital sigma', '\\Sigma'),
      item('capital-phi', 'Capital phi', '\\Phi'),
      item('capital-psi', 'Capital psi', '\\Psi'),
      item('capital-omega', 'Capital omega', '\\Omega'),
    ],
  },
  {
    id: 'operators',
    label: 'Operators',
    description: 'Calculus, series, set, and function operators',
    items: [
      item('sum', 'Summation', '\\sum_{#?}^{#?}#?', '\\sum_{i=1}^{n}x_i', true),
      item('product', 'Product', '\\prod_{#?}^{#?}#?', '\\prod_{i=1}^{n}x_i', true),
      item('integral', 'Definite integral', '\\int_{#?}^{#?}#?\\,d#?', '\\int_a^b f(x)\\,dx', true),
      item('double-integral', 'Double integral', '\\iint_{#?}#?\\,dA', '\\iint_D f\\,dA', true),
      item('contour-integral', 'Contour integral', '\\oint_{#?}#?\\,d#?', '\\oint_C f\\,dz', true),
      item('derivative', 'Derivative', '\\frac{d}{d#?}#?', '\\frac{d}{dx}f(x)', true),
      item('partial-derivative', 'Partial derivative', '\\frac{\\partial #?}{\\partial #?}', '\\frac{\\partial f}{\\partial x}', true),
      item('limit', 'Limit', '\\lim_{#?\\to #?}#?', '\\lim_{x\\to 0}f(x)', true),
      item('log-base', 'Logarithm with base', '\\log_{#?}\\left(#?\\right)', '\\log_b(x)', true),
      item('natural-log', 'Natural logarithm', '\\ln\\left(#?\\right)', '\\ln(x)', true),
      item('sine', 'Sine', '\\sin\\left(#?\\right)', '\\sin(x)', true),
      item('cosine', 'Cosine', '\\cos\\left(#?\\right)', '\\cos(x)', true),
      item('tangent', 'Tangent', '\\tan\\left(#?\\right)', '\\tan(x)', true),
      item('gradient', 'Gradient', '\\nabla'),
      item('partial', 'Partial', '\\partial'),
      item('union', 'Union', '\\cup'),
      item('intersection', 'Intersection', '\\cap'),
      item('set-minus', 'Set difference', '\\setminus'),
    ],
  },
  {
    id: 'relations',
    label: 'Relations',
    description: 'Equality, comparison, logic, and set relations',
    items: [
      item('equals', 'Equals', '='),
      item('not-equal', 'Not equal', '\\ne'),
      item('approximately', 'Approximately equal', '\\approx'),
      item('equivalent', 'Equivalent', '\\equiv'),
      item('proportional', 'Proportional to', '\\propto'),
      item('less-than', 'Less than', '<'),
      item('greater-than', 'Greater than', '>'),
      item('less-equal', 'Less than or equal', '\\le'),
      item('greater-equal', 'Greater than or equal', '\\ge'),
      item('much-less', 'Much less than', '\\ll'),
      item('much-greater', 'Much greater than', '\\gg'),
      item('element-of', 'Element of', '\\in'),
      item('not-element-of', 'Not an element of', '\\notin'),
      item('subset', 'Subset', '\\subset'),
      item('subset-equal', 'Subset or equal', '\\subseteq'),
      item('superset', 'Superset', '\\supset'),
      item('superset-equal', 'Superset or equal', '\\supseteq'),
      item('parallel', 'Parallel', '\\parallel'),
      item('perpendicular', 'Perpendicular', '\\perp'),
    ],
  },
  {
    id: 'arrows',
    label: 'Arrows',
    description: 'Directions, mappings, vectors, and logical arrows',
    items: [
      item('right-arrow', 'Right arrow', '\\rightarrow'),
      item('left-arrow', 'Left arrow', '\\leftarrow'),
      item('left-right-arrow', 'Left and right arrow', '\\leftrightarrow'),
      item('right-double-arrow', 'Right double arrow', '\\Rightarrow'),
      item('left-double-arrow', 'Left double arrow', '\\Leftarrow'),
      item('iff-arrow', 'If and only if', '\\Leftrightarrow'),
      item('long-right-arrow', 'Long right arrow', '\\longrightarrow'),
      item('long-left-arrow', 'Long left arrow', '\\longleftarrow'),
      item('maps-to', 'Maps to', '\\mapsto'),
      item('up-arrow', 'Up arrow', '\\uparrow'),
      item('down-arrow', 'Down arrow', '\\downarrow'),
      item('up-down-arrow', 'Up and down arrow', '\\updownarrow'),
      item('vector', 'Vector accent', '\\vec{#?}', '\\vec{v}', true),
      item('over-arrow', 'Arrow over expression', '\\overrightarrow{#?}', '\\overrightarrow{AB}', true),
    ],
  },
  {
    id: 'structures',
    label: 'Structures & misc',
    description: 'Matrices, cases, accents, number sets, and logic',
    items: [
      item('matrix-2x2', 'Two by two matrix', '\\begin{bmatrix}#? & #? \\\\ #? & #?\\end{bmatrix}', '\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}', true),
      item('matrix-3x3', 'Three by three matrix', '\\begin{bmatrix}#? & #? & #? \\\\ #? & #? & #? \\\\ #? & #? & #?\\end{bmatrix}', '\\begin{bmatrix}a&b&c\\\\d&e&f\\\\g&h&i\\end{bmatrix}', true),
      item('cases', 'Piecewise cases', '\\begin{cases}#? & #? \\\\ #? & #?\\end{cases}', '\\begin{cases}x&x\\ge0\\\\-x&x<0\\end{cases}', true),
      item('aligned', 'Aligned equations', '\\begin{aligned}#? &= #? \\\\ #? &= #?\\end{aligned}', '\\begin{aligned}a&=b\\\\c&=d\\end{aligned}', true),
      item('overline', 'Overline', '\\overline{#?}', '\\overline{x}', true),
      item('underline', 'Underline', '\\underline{#?}', '\\underline{x}', true),
      item('hat', 'Hat accent', '\\hat{#?}', '\\hat{x}', true),
      item('tilde', 'Tilde accent', '\\widetilde{#?}', '\\widetilde{x}', true),
      item('infinity', 'Infinity', '\\infty'),
      item('real-numbers', 'Real numbers', '\\mathbb{R}'),
      item('natural-numbers', 'Natural numbers', '\\mathbb{N}'),
      item('integers', 'Integers', '\\mathbb{Z}'),
      item('rational-numbers', 'Rational numbers', '\\mathbb{Q}'),
      item('complex-numbers', 'Complex numbers', '\\mathbb{C}'),
      item('empty-set', 'Empty set', '\\varnothing'),
      item('angle', 'Angle', '\\angle'),
      item('degree', 'Degrees', '^{\\circ}', '45^{\\circ}'),
      item('forall', 'For all', '\\forall'),
      item('exists', 'There exists', '\\exists'),
      item('therefore', 'Therefore', '\\therefore'),
      item('because', 'Because', '\\because'),
      item('horizontal-dots', 'Horizontal dots', '\\cdots'),
      item('vertical-dots', 'Vertical dots', '\\vdots'),
      item('diagonal-dots', 'Diagonal dots', '\\ddots'),
    ],
  },
]

