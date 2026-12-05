function retro --description 'End-of-day pi retro: review today\'s sessions and improve prompts, skills, and tools'
    # retro            -> today
    # retro 2026-10-30 -> one day
    # retro --days 3   -> catch up after a few days off
    set -l args (string join ' ' -- $argv)
    cd $HOME; and pi --name "retro-"(date +%F) "/skill:daily-retro $args"
end
