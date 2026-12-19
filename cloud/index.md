# Home

${widgets.commandButton("New note", "Page: New")}  ${widgets.commandButton("Today", "Journal: Today")}  ${widgets.commandButton("Graph", "Graph: Explore")}

## Notes

Write here, or follow [[First steps]] to try links, tags and queries. Type `/` on a fresh line for blocks and commands.

## Open tasks

${query[[
  from t = index.tasks()
  where not t.done
  order by t.pageLastModified desc
  limit 10
  select templates.taskItem(t)
]]}

## Recent notes

${query[[
  from p = index.contentPages()
  where p.name ~= "index"
  order by p.lastModified desc
  limit 8
  select templates.pageItem(p)
]]}
