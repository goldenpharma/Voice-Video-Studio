"""The text normaliser: examples taken from the owner's mobile-failure skill (AT&T, T-Mobile, U.S., years, money, decades)."""

import pytest

from studio_worker.align.normalise import normalise, tokenize


@pytest.mark.parametrize(
    "text, expected",
    [
        ("AT&T", "a t and t"),
        ("T-Mobile", "t mobile"),
        ("U.S.", "u s"),
        ("the U.S. market", "the u s market"),
        ("2008", "two thousand and eight"),
        ("In 1999, Nokia", "in nineteen ninety nine nokia"),
        ("$29.7B", "twenty nine point seven billion dollars"),
        ("$29.7 billion", "twenty nine point seven billion dollars"),
        ("1990s", "nineteen nineties"),
        ("the '90s", "the nineties"),
        ("Sprint & Nextel", "sprint and nextel"),
        ("1,500 towers", "one thousand five hundred towers"),
        ("50%", "fifty percent"),
        ("the 3rd phone", "the third phone"),
        ("4G", "four g"),
        ("Amp'd Mobile", "ampd mobile"),
        ("“Hello,” he said.", "hello he said"),
        ("HTC and LG", "h t c and l g"),
    ],
)
def test_skill_examples(text, expected):
    assert " ".join(normalise(text)) == expected


def test_script_and_heard_forms_meet():
    # The recogniser writes numbers its own way; both sides end up the same.
    assert normalise("It cost $29.7B in 2008.") == normalise("It cost $29.7 billion in 2008")
    assert normalise("AT&T bought it") == normalise("A T and T bought it")


def test_tokens_remember_their_source_word():
    toks = tokenize("AT&T paid $29.7B.")
    assert toks[:4] == [("a", 0), ("t", 0), ("and", 0), ("t", 0)]
    assert ("paid", 1) in toks
    assert all(i == 2 for t, i in toks[5:])


def test_brand_map_applies_to_the_script_side():
    assert normalise("iDEN phones", brand_map={"iDEN": "eye den"}) == ["eye", "den", "phones"]
    assert normalise("iDEN phones") == ["iden", "phones"]


def test_tamil_keeps_letters_and_vowel_signs():
    assert normalise("வணக்கம், உலகம்!", "ta") == ["வணக்கம்", "உலகம்"]
